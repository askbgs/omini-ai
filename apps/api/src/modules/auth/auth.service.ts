import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { Prisma, type TokenPurpose, type Tx, type User } from '@omniai/database';
import { announcementFor, deviceName, type CodeSent, type Locale, type MeResponse, type Permission, type RoleKey } from '@omniai/shared';
import { randomToken, sha256, type Env } from '@omniai/shared/server';
import type { AuthedContext, RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import type { GooglePerson } from '../integrations/clients.js';
import { MailService } from '../mail/mail.service.js';
import { OrganizationsService } from '../organizations/organizations.service.js';
import { Switchboard } from '../platform/switchboard.js';
import { SessionService } from './session.service.js';
import { TwoStepService } from './two-step.service.js';

// OWASP's Argon2id baseline. The library's default algorithm is Argon2id.
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const LIFETIMES: Record<TokenPurpose, number> = { EMAIL_VERIFICATION: 900_000, PASSWORD_RESET: 3_600_000 };

/** Six digits are few: five tries for each code, a new one every minute, six in an hour. */
const TRIES = 5, PAUSE = 60_000, PER_HOUR = 6;

/** How long a login counts as recent. */
const FRESH = 15 * 60_000;

/** The same browser after an update is not a new device. */
const kind = (ua: string | null) => (ua ?? '').replace(/[\d._]+/g, '');

@Injectable()
export class AuthService {
  private readonly dummyHash = hash(randomToken(), ARGON);

  constructor(
    private readonly db: Database,
    private readonly sessions: SessionService,
    private readonly orgs: OrganizationsService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly twoStep: TwoStepService,
    private readonly switches: Switchboard,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async register(ctx: RequestContext, input: { name: string; email: string; password: string; locale: Locale }): Promise<string> {
    await this.assertOpen(input.email);
    const [passwordHash, emailEnabled] = await Promise.all([hash(input.password, ARGON), this.mail.enabled()]);
    try {
      const { user, session } = await this.db.system.$transaction(async (tx) => {
        const user = await this.create(tx, ctx, { name: input.name, email: input.email, locale: input.locale, passwordHash }), as = { ...ctx, user };
        // Without email there is nothing to confirm, so the credits come straight away.
        if (!emailEnabled) await this.orgs.grantSignupCredits(tx, as, user.id);
        return { user, session: await this.sessions.create(tx, user.id, ctx) };
      });
      // If this fails, the page asks for a code again.
      if (emailEnabled) await this.sendCode({ ...ctx, user }, false).catch(() => undefined);
      return session;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new AppError(409, 'EMAIL_TAKEN');
      throw error;
    }
  }

  /** Closed: the owner of a workspace can still bring somebody in. */
  private async assertOpen(email: string) {
    if (!(await this.switches.settings()).registration && !(await this.db.system.invitation.count({ where: { email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } }))) throw new AppError(403, 'REGISTRATION_CLOSED');
  }
  private async create(tx: Tx, ctx: RequestContext, data: Prisma.UserCreateInput) {
    // Somebody who deleted an account not long ago had the starting credits already.
    const former = await tx.formerAccount.count({ where: { emailHash: sha256(`former:${data.email}`) } });
    const user = await tx.user.create({ data: { ...data, ...(former && { signupCreditsGrantedAt: new Date() }) } });
    await this.orgs.create(tx, { ...ctx, user }, user.id, data.name);
    await this.audit.record(tx, { ...ctx, user }, 'user.registered', null);
    return user;
  }

  /**
   * Google says who it is. Known number: logged in. Known address: joined to that account, but only if the address surely belongs to this
   * person today and nothing speaks against it. Otherwise a new account, whose address needs no code any more.
   */
  async withGoogle(ctx: RequestContext, g: GooglePerson, locale: Locale): Promise<{ session: string; locale: Locale } | { ticket: string }> {
    const db = this.db.system;
    let user = (await db.user.findUnique({ where: { googleId: g.id } })) ?? (await this.joinGoogle(ctx, g));
    if (!user) {
      await this.assertOpen(g.email);
      try {
        user = await db.$transaction(async (tx) => {
          const made = await this.create(tx, ctx, { name: g.name, email: g.email, locale, googleId: g.id, emailVerifiedAt: new Date() });
          await this.orgs.grantSignupCredits(tx, { ...ctx, user: made }, made.id);
          return made;
        });
      } catch (e) {
        // Two windows at the same moment: the other one made the account.
        user = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' ? await db.user.findUnique({ where: { googleId: g.id } }) : null;
        if (!user) throw e;
      }
    }
    if (user.suspendedAt) throw new AppError(403, 'ACCOUNT_SUSPENDED');
    if (user.totpEnabledAt) return { ticket: await this.twoStep.ticket(user.id) };
    return { session: await this.enter(ctx, user), locale: user.locale };
  }
  private joinGoogle(ctx: RequestContext, g: GooglePerson): Promise<User | null> {
    return this.db.system.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { email: g.email } });
      if (!user) return null;
      // An unconfirmed account may have been opened by a stranger with this address. Staff and two-step login are too much to hand over then.
      const doubtful = !user.emailVerifiedAt;
      if (!g.owns || user.googleId || (doubtful && (user.platformRole !== 'USER' || user.totpEnabledAt))) throw new AppError(409, 'GOOGLE_PASSWORD');
      const { count } = await tx.user.updateMany({ where: { id: user.id, googleId: null, emailVerifiedAt: user.emailVerifiedAt }, data: { googleId: g.id, ...(doubtful && { passwordHash: null, totpPending: null }) } });
      if (!count) throw new AppError(409, 'GOOGLE_PASSWORD');
      if (doubtful) { await this.sessions.revokeAll(tx, user.id); await tx.verificationToken.updateMany({ where: { userId: user.id, consumedAt: null }, data: { consumedAt: new Date() } }); }
      await this.audit.record(tx, { ...ctx, user }, 'user.google_linked', null);
      await this.markVerified(tx, { ...ctx, user }, user);
      return tx.user.findUniqueOrThrow({ where: { id: user.id } });
    });
  }

  async login(ctx: RequestContext, email: string, password: string): Promise<{ session: string } | { ticket: string }> {
    const user = await this.db.system.user.findUnique({ where: { email } });
    // Always verify something, so timing does not reveal which addresses exist.
    const valid = await verify(user?.passwordHash ?? (await this.dummyHash), password);
    if (!user || !valid) {
      await this.audit.record(this.db.system, { ...ctx, user: user ?? undefined }, 'user.login_failed', null);
      throw new AppError(401, 'INVALID_CREDENTIALS');
    }
    if (user.suspendedAt) throw new AppError(403, 'ACCOUNT_SUSPENDED');
    if (user.totpEnabledAt) return { ticket: await this.twoStep.ticket(user.id) };
    return { session: await this.enter(ctx, user) };
  }

  /** Everything was checked. A device not seen in the last 90 days is reported to the person. */
  async enter(ctx: RequestContext, user: User): Promise<string> {
    const { session, fresh } = await this.db.system.$transaction(async (tx) => {
      const before = await tx.session.findMany({ where: { userId: user.id, createdAt: { gt: new Date(Date.now() - 90 * 86_400_000) } }, select: { userAgent: true }, distinct: ['userAgent'], take: 200 });
      const fresh = before.length > 0 && !before.some((s) => kind(s.userAgent) === kind(ctx.userAgent)), device = deviceName(ctx.userAgent) ?? '';
      await this.audit.record(tx, { ...ctx, user }, 'user.logged_in', null, { device });
      if (fresh) await tx.notification.create({ data: { userId: user.id, type: 'security.newLogin', params: { device: device || '?', ip: ctx.ip, href: '/settings/security' } } });
      return { session: await this.sessions.create(tx, user.id, ctx), fresh };
    });
    if (fresh) await this.mail.send({ to: user.email, locale: user.locale, template: 'newLogin', vars: { name: user.name, device: deviceName(ctx.userAgent) ?? '?', ip: ctx.ip, url: `${this.env.APP_URL}/settings/security` } }, `login-${sha256(session).slice(0, 20)}`, ctx.requestId);
    return session;
  }
  home() { return this.env.APP_URL; }
  async assertPassword(ctx: AuthedContext, password: string) { if (!ctx.user.passwordHash) throw new AppError(409, 'PASSWORD_MISSING'); if (!(await verify(ctx.user.passwordHash, password))) throw new AppError(400, 'WRONG_PASSWORD', [{ field: 'password', message: 'passwordWrong' }]); }

  async me(ctx: AuthedContext): Promise<MeResponse> {
    const memberships = await this.db.system.organizationMember.findMany({
      where: { userId: ctx.user.id, organization: { deletedAt: null } },
      orderBy: { createdAt: 'asc' },
      include: { organization: true, role: { include: { permissions: true } } },
    });
    const { id, email, name, locale, platformRole, emailVerifiedAt, chatInstructions, totpEnabledAt } = ctx.user, [settings, emailEnabled] = await Promise.all([this.switches.settings(), this.mail.enabled()]);
    return {
      user: { id, email, name, locale, platformRole, emailVerified: emailVerifiedAt !== null, twoStep: totpEnabledAt !== null, hasPassword: ctx.user.passwordHash !== null, chatInstructions },
      session: { id: ctx.sessionId, shouldRefresh: ctx.shouldRefresh ?? false },
      organizations: await Promise.all(memberships.map(async (m) => ({
        id: m.organization.id, name: m.organization.name, role: m.role.organizationId ? ('CUSTOM' as const) : (m.role.key as RoleKey), roleName: m.role.name, suspended: m.organization.suspendedAt !== null,
        permissions: m.role.permissions.map((p) => p.permissionKey as Permission), features: await this.switches.features(m.organization.id),
      }))),
      announcement: announcementFor(settings.announcement, locale), twoStepMissing: platformRole !== 'USER' && settings.staffTwoStep && !totpEnabledAt,
      emailEnabled, mustConfirmEmail: emailEnabled && !emailVerifiedAt,
    };
  }

  /** Responds the same whether or not the address has an account. */
  async forgotPassword(ctx: RequestContext, email: string) {
    if (!(await this.mail.enabled())) throw new AppError(503, 'EMAIL_DISABLED');
    const user = await this.db.system.user.findUnique({ where: { email } });
    if (!user || user.suspendedAt) return;
    const token = await this.issueToken(this.db.system, user.id, 'PASSWORD_RESET');
    await this.mail.send(
      { to: user.email, locale: user.locale, template: 'reset', vars: { name: user.name, url: `${this.env.APP_URL}/reset-password?token=${token.value}` } },
      `reset-${token.id}`, ctx.requestId,
    );
  }

  async resetPassword(ctx: RequestContext, token: string, password: string) {
    const passwordHash = await hash(password, ARGON);
    await this.db.system.$transaction(async (tx) => {
      const user = await this.consumeToken(tx, token, 'PASSWORD_RESET');
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.verificationToken.updateMany({ where: { userId: user.id, purpose: 'PASSWORD_RESET', consumedAt: null }, data: { consumedAt: new Date() } });
      await this.sessions.revokeAll(tx, user.id);
      // Using the emailed link also proves the address.
      await this.markVerified(tx, { ...ctx, user }, user);
      await this.audit.record(tx, { ...ctx, user }, 'user.password_reset', null);
    });
  }

  async changePassword(ctx: AuthedContext, currentPassword: string, newPassword: string) {
    if (!ctx.user.passwordHash) throw new AppError(409, 'PASSWORD_MISSING');
    if (!(await verify(ctx.user.passwordHash, currentPassword))) throw new AppError(400, 'WRONG_PASSWORD');
    const passwordHash = await hash(newPassword, ARGON);
    await this.db.system.$transaction(async (tx) => {
      await tx.user.update({ where: { id: ctx.user.id }, data: { passwordHash } });
      await this.sessions.revokeAll(tx, ctx.user.id, ctx.sessionId);
      await this.audit.record(tx, ctx, 'user.password_changed', null);
    });
  }

  /** For people who came with Google. An open computer must not be enough to take over the account, so the login has to be recent. */
  async setPassword(ctx: AuthedContext, newPassword: string) {
    if (ctx.user.passwordHash) throw new AppError(409, 'WRONG_PASSWORD');
    if (!(await this.db.system.session.count({ where: { id: ctx.sessionId, createdAt: { gt: new Date(Date.now() - FRESH) } } }))) throw new AppError(403, 'LOGIN_AGAIN');
    const passwordHash = await hash(newPassword, ARGON);
    await this.db.system.$transaction(async (tx) => {
      if (!(await tx.user.updateMany({ where: { id: ctx.user.id, passwordHash: null }, data: { passwordHash } })).count) return;
      await this.sessions.revokeAll(tx, ctx.user.id, ctx.sessionId);
      await this.audit.record(tx, ctx, 'user.password_set', null);
    });
  }

  /** The code from the email. Each try is counted before it is looked at, so many at once gain nothing. */
  async confirmEmail(ctx: AuthedContext, code: string) {
    if (ctx.user.emailVerifiedAt) return;
    const row = await this.db.system.verificationToken.findFirst({ where: { userId: ctx.user.id, purpose: 'EMAIL_VERIFICATION', consumedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    const open = row && { id: row.id, consumedAt: null, attempts: { lt: TRIES } };
    if (!open || !(await this.db.system.verificationToken.updateMany({ where: open, data: { attempts: { increment: 1 } } })).count) throw new AppError(400, 'EMAIL_CODE_EXPIRED');
    if (!timingSafeEqual(Buffer.from(row.tokenHash), Buffer.from(sha256(`${row.id}:${code}`)))) throw new AppError(400, 'EMAIL_CODE');
    await this.db.system.$transaction(async (tx) => {
      const { count } = await tx.verificationToken.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } });
      if (count) await this.markVerified(tx, ctx, ctx.user);
    });
  }

  /** Sends a code, unless one is on its way already. With `again`, a new one takes the place of the old. */
  async sendCode(ctx: RequestContext & { user: User }, again: boolean): Promise<CodeSent> {
    if (!(await this.mail.enabled())) throw new AppError(503, 'EMAIL_DISABLED');
    if (ctx.user.emailVerifiedAt) return { wait: 0 };
    const id = randomUUID(), code = String(randomInt(1_000_000)).padStart(6, '0'), now = Date.now();
    const wait = await this.db.system.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM users WHERE id = ${ctx.user.id}::uuid FOR UPDATE`; // two windows ask at the same moment
      const sent = await tx.verificationToken.findMany({ where: { userId: ctx.user.id, purpose: 'EMAIL_VERIFICATION', createdAt: { gt: new Date(now - 3_600_000) } }, orderBy: { createdAt: 'desc' } }), last = sent[0];
      const pause = last ? last.createdAt.getTime() + PAUSE - now : 0, works = !!last && !last.consumedAt && last.expiresAt.getTime() > now && last.attempts < TRIES;
      if (pause > 0 || (works && !again)) return Math.max(0, pause);
      if (sent.length >= PER_HOUR) throw new AppError(429, 'RATE_LIMITED');
      await tx.verificationToken.updateMany({ where: { userId: ctx.user.id, purpose: 'EMAIL_VERIFICATION', consumedAt: null }, data: { consumedAt: new Date() } });
      await tx.verificationToken.create({ data: { id, userId: ctx.user.id, purpose: 'EMAIL_VERIFICATION', tokenHash: sha256(`${id}:${code}`), expiresAt: new Date(now + LIFETIMES.EMAIL_VERIFICATION) } });
      return null;
    });
    if (wait !== null) return { wait: Math.ceil(wait / 1000) };
    if (!(await this.mail.send({ to: ctx.user.email, locale: ctx.user.locale, template: 'verify', vars: { name: ctx.user.name, code, url: `${this.env.APP_URL}/verify-email` } }, `verify-${id}`, ctx.requestId))) {
      await this.db.system.verificationToken.deleteMany({ where: { id } }); // it never left, so it does not count
      throw new AppError(503, 'EMAIL_UNREACHABLE');
    }
    return { wait: PAUSE / 1000 };
  }

  private async markVerified(tx: Tx, ctx: RequestContext, user: User) {
    if (user.emailVerifiedAt) return;
    await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    await this.audit.record(tx, ctx, 'user.email_verified', null);
    await this.orgs.grantSignupCredits(tx, ctx, user.id);
  }

  private async issueToken(tx: Tx, userId: string, purpose: 'PASSWORD_RESET') {
    const value = randomToken();
    const row = await tx.verificationToken.create({ data: { userId, purpose, tokenHash: sha256(value), expiresAt: new Date(Date.now() + LIFETIMES[purpose]) } });
    return { id: row.id, value };
  }

  /** Single use, including under concurrent requests: only one UPDATE can match. */
  private async consumeToken(tx: Tx, token: string, purpose: 'PASSWORD_RESET'): Promise<User> {
    const where = { tokenHash: sha256(token), purpose, consumedAt: null, expiresAt: { gt: new Date() } };
    const { count } = await tx.verificationToken.updateMany({ where, data: { consumedAt: new Date() } });
    if (!count) throw new AppError(400, 'TOKEN_INVALID');
    const row = await tx.verificationToken.findUniqueOrThrow({ where: { tokenHash: where.tokenHash }, include: { user: true } });
    return row.user;
  }
}
