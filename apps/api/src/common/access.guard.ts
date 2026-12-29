import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { canEmailCustomers, EMAIL_SETTING, readEmailSettings, sha256, type Env } from '@omniai/shared/server';
import { STAFF_CAN, type Feature, type Permission, type PlatformPermission, type RoleKey } from '@omniai/shared';
import type { Request } from 'express';
import { SessionService, SESSION_COOKIE } from '../modules/auth/session.service.js';
import { Switchboard } from '../modules/platform/switchboard.js';
import { FEATURE, PERMISSION, PLATFORM_ADMIN, PUBLIC, RATE_LIMIT, UNCONFIRMED, type RateLimitRule } from './context.js';
import { AppError } from './errors.js';
import { Database, ENV } from './infra.module.js';
import { RateLimiter } from './rate-limiter.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Runs on every route: origin check, rate limit, session, then workspace permission. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly limiter: RateLimiter,
    private readonly db: Database,
    private readonly switches: Switchboard,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Without working email no code could arrive, so nobody is shut out then. */
  private async unconfirmed(user: { emailVerifiedAt: Date | null }): Promise<boolean> {
    return !user.emailVerifiedAt && canEmailCustomers(this.env, readEmailSettings((await this.db.system.systemSetting.findUnique({ where: { key: EMAIL_SETTING } }))?.value));
  }

  async canActivate(host: ExecutionContext): Promise<boolean> {
    const req = host.switchToHttp().getRequest<Request>();
    const read = <T>(key: string) => this.reflector.getAllAndOverride<T | undefined>(key, [host.getHandler(), host.getClass()]);
    const cookie: unknown = req.cookies?.[SESSION_COOKIE];

    // CSRF: browsers always send Origin on writes, so a cookie without our Origin is not our page.
    if (!SAFE.has(req.method)) {
      const origin = req.headers.origin;
      if (origin ? origin !== new URL(this.env.APP_URL).origin : cookie) throw new AppError(403, 'BAD_ORIGIN');
    }

    const rule = read<RateLimitRule>(RATE_LIMIT);
    if (rule) {
      const route = `${host.getClass().name}.${host.getHandler().name}`;
      await this.limiter.hit(`${route}:ip:${req.ctx.ip}`, { ...rule, limit: rule.limit * 5 }, true);
      const email: unknown = (req.body as { email?: unknown } | undefined)?.email;
      if (typeof email === 'string') await this.limiter.hit(`${route}:email:${sha256(email.trim().toLowerCase())}`, rule, true);
    }

    const open = read<true | 'optional'>(PUBLIC);
    if (open === 'optional' && typeof cookie === 'string') {
      const visitor = await this.sessions.resolve(cookie);
      if (visitor && !visitor.user.suspendedAt && !(await this.unconfirmed(visitor.user))) req.ctx.user = visitor.user;
    }
    if (open) return true;

    const session = typeof cookie === 'string' ? await this.sessions.resolve(cookie) : null;
    if (!session) throw new AppError(401, 'UNAUTHENTICATED');
    if (session.user.suspendedAt) throw new AppError(403, 'ACCOUNT_SUSPENDED');
    req.ctx.user = session.user;
    req.ctx.sessionId = session.id;
    req.ctx.shouldRefresh = session.shouldRefresh;
    await this.limiter.hit(`user:${session.user.id}`, { limit: 600, windowSec: 60 }, false);

    if (!read<boolean>(UNCONFIRMED) && (await this.unconfirmed(session.user))) throw new AppError(403, 'EMAIL_NOT_CONFIRMED');

    const staff = read<PlatformPermission>(PLATFORM_ADMIN);
    if (staff) {
      if (!STAFF_CAN[session.user.platformRole].includes(staff)) throw new AppError(403, 'FORBIDDEN');
      if (!session.user.totpEnabledAt && (await this.switches.settings()).staffTwoStep) throw new AppError(403, 'TWO_STEP_REQUIRED');
    }

    const permission = read<Permission>(PERMISSION);
    if (permission) {
      const orgId = req.headers['x-organization-id'];
      // Not a member and no such workspace look the same from outside.
      if (typeof orgId !== 'string' || !UUID.test(orgId)) throw new AppError(403, 'FORBIDDEN');
      // One question instead of four, because every request asks it.
      const [member] = await this.db.system.$queryRaw<{ id: string; key: string; own: boolean; suspended: boolean; permissions: string[] }[]>`
        SELECT m.id, r.key, r.organization_id IS NOT NULL AS own, o.suspended_at IS NOT NULL AS suspended, ARRAY(SELECT p.permission_key FROM role_permissions p WHERE p.role_id = r.id) AS permissions
        FROM organization_members m JOIN organizations o ON o.id = m.organization_id AND o.deleted_at IS NULL JOIN roles r ON r.id = m.role_id
        WHERE m.organization_id = ${orgId}::uuid AND m.user_id = ${session.user.id}::uuid`;
      if (!member?.permissions.includes(permission)) throw new AppError(403, 'FORBIDDEN');
      if (member.suspended) throw new AppError(403, 'WORKSPACE_SUSPENDED');
      req.ctx.org = { id: orgId.toLowerCase(), memberId: member.id, role: (member.own ? 'CUSTOM' : member.key) as RoleKey | 'CUSTOM', permissions: member.permissions as Permission[] };
      const feature = read<Feature>(FEATURE);
      if (feature && !(await this.switches.open(orgId, feature))) throw new AppError(403, 'FEATURE_OFF');
    }
    return true;
  }
}
