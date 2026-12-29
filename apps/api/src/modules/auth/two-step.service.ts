import { Inject, Injectable } from '@nestjs/common';
import { decryptSecret, encryptSecret } from '@omniai/ai';
import type { Tx, User } from '@omniai/database';
import type { TwoStepState } from '@omniai/shared';
import { randomToken, sha256, type Env } from '@omniai/shared/server';
import type { Redis } from 'ioredis';
import type { AuthedContext, RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV, REDIS } from '../../common/infra.module.js';
import { RateLimiter } from '../../common/rate-limiter.js';
import { AuditService } from '../audit/audit.service.js';
import { MailService } from '../mail/mail.service.js';
import { Switchboard } from '../platform/switchboard.js';
import { SessionService } from './session.service.js';
import { newRecoveryCodes, newSecret, otpauth, stepOf } from './totp.js';

const TICKET_SEC = 300;
const TRIES = { limit: 10, windowSec: 900 };

/** The second step of a login: a code from an app, or one of ten recovery codes. */
@Injectable()
export class TwoStepService {
  constructor(
    private readonly db: Database, private readonly sessions: SessionService, private readonly audit: AuditService, private readonly mail: MailService, private readonly limiter: RateLimiter, private readonly switches: Switchboard,
    @Inject(REDIS) private readonly redis: Redis, @Inject(ENV) private readonly env: Env,
  ) {}
  private key() { if (!this.env.AI_ENCRYPTION_KEY) throw new AppError(503, 'ENCRYPTION_NOT_CONFIGURED'); return this.env.AI_ENCRYPTION_KEY; }
  private seal = (userId: string, secret: string) => encryptSecret(secret, this.key(), `totp:${userId}`);
  private unseal = (userId: string, sealed: string) => decryptSecret(sealed, this.key(), `totp:${userId}`);

  // --- Logging in ---

  /** The password was right. The ticket stands for that, and is worth nothing without a code. */
  async ticket(userId: string): Promise<string> {
    const value = randomToken();
    await this.redis.set(`login:${sha256(value)}`, userId, 'EX', TICKET_SEC).catch(() => { throw new AppError(503, 'SERVICE_UNAVAILABLE'); });
    return value;
  }
  async finish(ctx: RequestContext, ticket: string, code: string): Promise<User> {
    const key = `login:${sha256(ticket)}`, userId = await this.redis.get(key).catch(() => { throw new AppError(503, 'SERVICE_UNAVAILABLE'); });
    if (!userId) throw new AppError(401, 'TWO_STEP_EXPIRED');
    const user = await this.db.system.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.suspendedAt) throw new AppError(403, 'ACCOUNT_SUSPENDED');
    await this.check({ ...ctx, user }, user, code);
    // Only one of two simultaneous requests gets the ticket.
    if (!(await this.redis.del(key))) throw new AppError(401, 'TWO_STEP_EXPIRED');
    return user;
  }

  /** For a step that cannot be undone. */
  prove(ctx: AuthedContext, code: string) { return this.check(ctx, ctx.user, code); }

  /** Every code works once. Counted for the person, so a new ticket or address does not bring new tries. */
  private async check(ctx: RequestContext, user: User, code: string) {
    await this.limiter.hit(`two-step:${user.id}`, TRIES, true);
    if (!user.totpSecret || !user.totpEnabledAt) throw new AppError(409, 'TWO_STEP_OFF');
    let ok = false;
    if (code.length === 6) {
      const step = stepOf(this.unseal(user.id, user.totpSecret), code);
      ok = step !== null && (await this.db.system.user.updateMany({ where: { id: user.id, totpLastStep: { lt: step } }, data: { totpLastStep: step } })).count > 0;
    } else {
      ok = (await this.db.system.recoveryCode.updateMany({ where: { userId: user.id, codeHash: sha256(code), usedAt: null }, data: { usedAt: new Date() } })).count > 0;
      if (ok) {
        const left = await this.db.system.recoveryCode.count({ where: { userId: user.id, usedAt: null } });
        await this.audit.record(this.db.system, ctx, 'user.recovery_code_used', null, { left: String(left) });
        await this.db.system.notification.create({ data: { userId: user.id, type: 'security.codeUsed', params: { left: String(left), href: '/settings/security' } } });
      }
    }
    if (ok) return;
    await this.audit.record(this.db.system, ctx, 'user.two_step_failed', null);
    throw new AppError(400, 'TWO_STEP_CODE', [{ field: 'code', message: 'codeWrong' }]);
  }

  // --- Setting it up ---

  async state(ctx: AuthedContext): Promise<TwoStepState> {
    const { user } = ctx, required = user.platformRole !== 'USER' && (await this.switches.settings()).staffTwoStep;
    return { enabled: !!user.totpEnabledAt, since: user.totpEnabledAt?.toISOString() ?? null, required, codesLeft: user.totpEnabledAt ? await this.db.system.recoveryCode.count({ where: { userId: user.id, usedAt: null } }) : 0 };
  }
  /** Makes a secret that does nothing until a code made from it comes back. The caller has checked the password. */
  async begin(ctx: AuthedContext): Promise<{ secret: string; uri: string }> {
    if (ctx.user.totpEnabledAt) throw new AppError(409, 'TWO_STEP_ON');
    const secret = newSecret();
    await this.db.system.user.update({ where: { id: ctx.user.id }, data: { totpPending: this.seal(ctx.user.id, secret) } });
    return { secret, uri: otpauth(secret, ctx.user.email) };
  }
  async enable(ctx: AuthedContext, code: string): Promise<{ codes: string[] }> {
    const { user } = ctx;
    await this.limiter.hit(`two-step:${user.id}`, TRIES, true);
    if (user.totpEnabledAt) throw new AppError(409, 'TWO_STEP_ON');
    if (!user.totpPending) throw new AppError(409, 'TWO_STEP_EXPIRED');
    const step = stepOf(this.unseal(user.id, user.totpPending), code);
    if (step === null) throw new AppError(400, 'TWO_STEP_CODE', [{ field: 'code', message: 'codeWrong' }]);
    return this.db.system.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id: user.id, totpEnabledAt: null, totpPending: user.totpPending }, data: { totpSecret: user.totpPending, totpPending: null, totpEnabledAt: new Date(), totpLastStep: step } });
      if (!count) throw new AppError(409, 'TWO_STEP_EXPIRED');
      await this.sessions.revokeAll(tx, user.id, ctx.sessionId); // others came in without a code
      await this.audit.record(tx, ctx, 'user.two_step_on', null);
      return { codes: await this.newCodes(tx, user.id) };
    });
  }
  async renewCodes(ctx: AuthedContext, code: string): Promise<{ codes: string[] }> {
    await this.check(ctx, ctx.user, code);
    return this.db.system.$transaction(async (tx) => { await this.audit.record(tx, ctx, 'user.recovery_codes_renewed', null); return { codes: await this.newCodes(tx, ctx.user.id) }; });
  }
  async disable(ctx: AuthedContext, code: string) {
    if ((await this.state(ctx)).required) throw new AppError(403, 'TWO_STEP_REQUIRED');
    await this.check(ctx, ctx.user, code);
    await this.off(ctx, ctx.user, 'user.two_step_off');
  }
  /** Also for administrators, when somebody has lost the phone and the codes. */
  async off(ctx: RequestContext, user: User, action: 'user.two_step_off' | 'admin.two_step_reset') {
    await this.db.system.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { totpSecret: null, totpPending: null, totpEnabledAt: null, totpLastStep: 0 } });
      await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.notification.create({ data: { userId: user.id, type: 'security.twoStepOff', params: { href: '/settings/security' } } });
      await this.audit.record(tx, ctx, action, null, { email: user.email });
    });
    await this.mail.send({ to: user.email, locale: user.locale, template: 'twoStepOff', vars: { name: user.name, url: `${this.env.APP_URL}/settings/security` } }, `two-step-off-${user.id}-${Date.now()}`, ctx.requestId);
  }
  private async newCodes(tx: Tx, userId: string): Promise<string[]> {
    const codes = newRecoveryCodes();
    await tx.recoveryCode.deleteMany({ where: { userId } });
    await tx.recoveryCode.createMany({ data: codes.map((c) => ({ userId, codeHash: sha256(c) })) });
    return codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`);
  }
}
