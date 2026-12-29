import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Feature, Permission, PlatformPermission, RoleKey } from '@omniai/shared';
import type { Request } from 'express';
import type { User } from '@omniai/database';

export interface TenantContext { id: string; memberId: string; role: RoleKey | 'CUSTOM'; permissions: Permission[] }

/** Filled in by the middleware and AccessGuard; everything a service needs to know about the caller. */
export interface RequestContext {
  requestId: string;
  ip: string;
  userAgent: string | null;
  user?: User;
  sessionId?: string;
  shouldRefresh?: boolean;
  org?: TenantContext;
}

export type AuthedContext = RequestContext & Required<Pick<RequestContext, 'user' | 'sessionId'>>;
export type OrgContext = AuthedContext & { org: TenantContext };

declare module 'express' {
  interface Request { ctx: RequestContext }
}

export const Ctx = createParamDecorator((_: unknown, host: ExecutionContext) => host.switchToHttp().getRequest<Request>().ctx);

export const PUBLIC = 'omniai:public';
/** Open to signed-in people who have not confirmed their email address yet. Everything else waits for that. */
export const UNCONFIRMED = 'omniai:unconfirmed';
export const Unconfirmed = () => SetMetadata(UNCONFIRMED, true);
export const PERMISSION = 'omniai:permission';
export const PLATFORM_ADMIN = 'omniai:platform-admin';
export const RATE_LIMIT = 'omniai:rate-limit';

/** Routes need a signed-in user unless marked public. */
export const Public = () => SetMetadata(PUBLIC, true);
/** Public, but `ctx.user` is filled in when the visitor happens to be signed in. */
export const OptionalUser = () => SetMetadata(PUBLIC, 'optional');
/** For staff who run the platform. Unrelated to workspace roles. Name what the route needs; STAFF_CAN says who has it. On a method it replaces what the class says. */
export const PlatformAdmin = (needs: PlatformPermission) => SetMetadata(PLATFORM_ADMIN, needs);
export const FEATURE = 'omniai:feature';
/** Part of a module that administrators can switch off. */
export const OfFeature = (feature: Feature) => SetMetadata(FEATURE, feature);
/** Requires the X-Organization-Id header, membership in that workspace, and this permission. */
export const RequirePermission = (permission: Permission) => SetMetadata(PERMISSION, permission);

export interface RateLimitRule { limit: number; windowSec: number }
/** Counted per route, separately by IP address and by the email in the body. */
export const RateLimit = (limit: number, windowSec: number) => SetMetadata(RATE_LIMIT, { limit, windowSec } satisfies RateLimitRule);
