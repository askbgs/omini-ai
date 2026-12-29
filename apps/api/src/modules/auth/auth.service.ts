import { Inject, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { Prisma, type TokenPurpose, type Tx, type User } from '@omniai/database';
import { announcementFor, deviceName, type Locale, type MeResponse, type Permission, type RoleKey } from '@omniai/shared';
import { randomToken, sha256, type Env } from '@omniai/shared/server';
import type { AuthedContext, RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { MailService } from '../mail/mail.service.js';
import { OrganizationsService } from '../organizations/organizations.service.js';
import { Switchboard } from '../platform/switchboard.js';
import { SessionService } from './session.service.js';
import { TwoStepService } from './two-step.service.js';

// OWASP's Argon2id baseline. The library's default algorithm is Argon2id.
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const LIFETIMES: Record<TokenPurpose, number> = { EMAIL_VERIFICATION: 86_400_000, PASSWORD_RESET: 3_600_000 };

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
    // Closed: the owner of a workspace can still bring somebody in.
    if (!(await this.switches.settings()).registration && !(await this.db.system.invitation.count({ where: { email: input.email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } }))) throw new AppError(403, 'REGISTRATION_CLOSED');
    const [passwordHash, emailEnabled] = await Promise.all([hash(input.password, ARGON), this.mail.enabled()]);
    try {
      const { user, session, verification } = await this.db.system.$transaction(async (tx) => {
        const user = await tx.user.create({ data: { name: input.name, email: input.email, locale: input.locale, passwordHash } });
        const as = { ...ctx, user };
        await this.orgs.create(tx, as, user.id, input.name);
        await this.audit.record(tx, as, 'user.registered', null);
        // Without email there is nothing to confirm, so the credits come straight away.
        if (!emailEnabled) await this.orgs.grantSignupCredits(tx, as, user.id);
        return { user, session: await this.sessions.create(tx, user.id, ctx), verification: await this.issueToken(tx, user.id, 'EMAIL_VERIFICATION') };
      });
      await this.sendVerification(user, verification, ctx.requestId);
      return session;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new AppError(409, 'EMAIL_TAKEN');
      throw error;
    }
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
  async assertPassword(ctx: AuthedContext, password: string) { if (!(await verify(ctx.user.passwordHash, password))) throw new AppError(400, 'WRONG_PASSWORD', [{ field: 'password', message: 'passwordWrong' }]); }

  async me(ctx: AuthedContext): Promise<MeResponse> {
    const memberships = await this.db.system.organizationMember.findMany({
      where: { userId: ctx.user.id, organization: { deletedAt: null } },
      orderBy: { createdAt: 'asc' },
      include: { organization: true, role: { include: { permissions: true } } },
    });
    const { id, email, name, locale, platformRole, emailVerifiedAt, chatInstructions, totpEnabledAt } = ctx.user, settings = await this.switches.settings();
    return {
      user: { id, email, name, locale, platformRole, emailVerified: emailVerifiedAt !== null, twoStep: totpEnabledAt !== null, chatInstructions },
      session: { id: ctx.sessionId, shouldRefresh: ctx.shouldRefresh ?? false },
      organizations: await Promise.all(memberships.map(async (m) => ({
        id: m.organization.id, name: m.organization.name, role: m.role.organizationId ? ('CUSTOM' as const) : (m.role.key as RoleKey), roleName: m.role.name, suspended: m.organization.suspendedAt !== null,
        permissions: m.role.permissions.map((p) => p.permissionKey as Permission), features: await this.switches.features(m.organization.id),
      }))),
      announcement: announcementFor(settings.announcement, locale), twoStepMissing: platformRole !== 'USER' && settings.staffTwoStep && !totpEnabledAt,
      emailEnabled: await this.mail.enabled(),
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
    if (!(await verify(ctx.user.passwordHash, currentPassword))) throw new AppError(400, 'WRONG_PASSWORD');
    const passwordHash = await hash(newPassword, ARGON);
    await this.db.system.$transaction(async (tx) => {
      await tx.user.update({ where: { id: ctx.user.id }, data: { passwordHash } });
      await this.sessions.revokeAll(tx, ctx.user.id, ctx.sessionId);
      await this.audit.record(tx, ctx, 'user.password_changed', null);
    });
  }

  async verifyEmail(ctx: RequestContext, token: string) {
    await this.db.system.$transaction(async (tx) => {
      const user = await this.consumeToken(tx, token, 'EMAIL_VERIFICATION');
      await this.markVerified(tx, { ...ctx, user }, user);
    });
  }

  async resendVerification(ctx: AuthedContext) {
    if (!(await this.mail.enabled())) throw new AppError(503, 'EMAIL_DISABLED');
    if (ctx.user.emailVerifiedAt) return;
    await this.sendVerification(ctx.user, await this.issueToken(this.db.system, ctx.user.id, 'EMAIL_VERIFICATION'), ctx.requestId);
  }

  private async markVerified(tx: Tx, ctx: RequestContext, user: User) {
    if (user.emailVerifiedAt) return;
    await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    await this.audit.record(tx, ctx, 'user.email_verified', null);
    await this.orgs.grantSignupCredits(tx, ctx, user.id);
  }

  private async issueToken(tx: Tx, userId: string, purpose: TokenPurpose) {
    const value = randomToken();
    const row = await tx.verificationToken.create({ data: { userId, purpose, tokenHash: sha256(value), expiresAt: new Date(Date.now() + LIFETIMES[purpose]) } });
    return { id: row.id, value };
  }

  /** Single use, including under concurrent requests: only one UPDATE can match. */
  private async consumeToken(tx: Tx, token: string, purpose: TokenPurpose): Promise<User> {
    const where = { tokenHash: sha256(token), purpose, consumedAt: null, expiresAt: { gt: new Date() } };
    const { count } = await tx.verificationToken.updateMany({ where, data: { consumedAt: new Date() } });
    if (!count) throw new AppError(400, 'TOKEN_INVALID');
    const row = await tx.verificationToken.findUniqueOrThrow({ where: { tokenHash: where.tokenHash }, include: { user: true } });
    return row.user;
  }

  private sendVerification(user: User, token: { id: string; value: string }, requestId: string) {
    return this.mail.send(
      { to: user.email, locale: user.locale, template: 'verify', vars: { name: user.name, url: `${this.env.APP_URL}/verify-email?token=${token.value}` } },
      `verify-${token.id}`, requestId,
    );
  }
}
