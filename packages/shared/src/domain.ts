export const LOCALES = ['en', 'ta', 'si'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

export const ROLE_KEYS = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const PERMISSIONS = [
  'org.read', 'org.update', 'members.read', 'members.invite', 'members.manage', 'billing.read', 'billing.manage', 'audit.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Every error the API can return. The web app has a translation for each one. */
export const ERROR_CODES = [
  'VALIDATION_FAILED', 'UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND', 'RATE_LIMITED', 'INTERNAL', 'BAD_ORIGIN',
  'EMAIL_TAKEN', 'INVALID_CREDENTIALS', 'ACCOUNT_SUSPENDED', 'TOKEN_INVALID', 'EMAIL_DISABLED', 'WRONG_PASSWORD',
  'ALREADY_MEMBER', 'ALREADY_INVITED', 'INVITATION_EMAIL_MISMATCH', 'MEMBER_LIMIT_REACHED', 'LAST_OWNER', 'INSUFFICIENT_CREDITS',
  'SERVICE_UNAVAILABLE',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const MILLICREDITS = 1000;

export interface MeResponse {
  user: { id: string; email: string; name: string; emailVerified: boolean; locale: Locale; platformRole: 'USER' | 'SUPPORT' | 'ADMIN' };
  session: { id: string; shouldRefresh: boolean };
  organizations: { id: string; name: string; role: RoleKey; permissions: Permission[] }[];
  emailEnabled: boolean;
}

export interface CreditBalance { balance: number; reserved: number; available: number }

export interface DashboardResponse {
  plan: { key: string; status: string } | null;
  credits: CreditBalance | null;
  members: { count: number; limit: number };
  openInvitations: number;
  activity: ActivityItem[] | null;
}

export interface ActivityItem { id: string; action: string; actorName: string | null; metadata: Record<string, string>; createdAt: string }
export interface MemberItem { id: string; userId: string; name: string; email: string; role: RoleKey; joinedAt: string }
export interface InvitationItem { id: string; email: string; role: RoleKey; expiresAt: string }
export interface SessionItem { id: string; userAgent: string | null; ipAddress: string | null; lastSeenAt: string; current: boolean }
export interface NotificationItem { id: string; type: string; params: Record<string, string>; readAt: string | null; createdAt: string }
export interface CreditTransactionItem { id: string; type: string; amount: number; balanceAfter: number; module: string | null; createdAt: string }
export interface PlanItem { key: string; priceLkrCents: number | null; priceUsdCents: number | null; monthlyCredits: number; maxMembers: number }
export interface Page<T> { items: T[]; nextCursor: string | null }
export interface InvitationPreview { organizationName: string; email: string; role: RoleKey }
