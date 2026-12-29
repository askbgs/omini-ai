import { z } from 'zod';
import { LOCALES, PERMISSIONS, type Locale, type Permission } from './domain.js';

// --- People who run the platform. Unrelated to the roles inside a workspace. ---

export const PLATFORM_PERMISSIONS = ['view', 'support', 'users', 'billing', 'settings', 'staff'] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];
export const PLATFORM_ROLES = ['USER', 'SUPPORT', 'ADMIN'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];
/** Support staff look things up and answer questions. Everything that changes something needs an administrator. */
export const STAFF_CAN: Record<PlatformRole, readonly PlatformPermission[]> = { USER: [], SUPPORT: ['view', 'support'], ADMIN: PLATFORM_PERMISSIONS };

// --- Switches ---

export const FEATURES = ['chat', 'agents', 'images', 'videos', 'whatsapp', 'workflows', 'assistant', 'knowledge'] as const;
export type Feature = (typeof FEATURES)[number];
export const FEATURE_MODES = ['ON', 'SOME', 'OFF'] as const;
const flag = z.object({ mode: z.enum(FEATURE_MODES).default('ON'), workspaces: z.array(z.uuid()).max(200).default([]) });
const line = z.string().trim().max(300, 'tooLong').default('');
export const platformSettingsSchema = z.object({
  /** Off: only people with an open invitation can sign up. */
  registration: z.boolean().default(true),
  staffTwoStep: z.boolean().default(false),
  announcement: z.object({ on: z.boolean().default(false), en: line, ta: line, si: line }).default({ on: false, en: '', ta: '', si: '' }),
  features: z.partialRecord(z.enum(FEATURES), flag).default({}),
});
export type PlatformSettings = z.output<typeof platformSettingsSchema>;

// --- Two-step login ---

/** A code from the app, or a recovery code. Spaces and hyphens do not matter. */
const anyCode = z.string().max(40).transform((v) => v.replace(/[\s-]/g, '').toLowerCase()).pipe(z.string().regex(/^(\d{6}|[a-z2-7]{10})$/, 'code'));
const appCode = z.string().max(20).transform((v) => v.replace(/\s/g, '')).pipe(z.string().regex(/^\d{6}$/, 'code'));
const currentPassword = z.string().min(1, 'required').max(128, 'tooLong');
export const loginCodeSchema = z.object({ ticket: z.string().min(20).max(200), code: anyCode });
export const twoStepSetupSchema = z.object({ password: currentPassword });
export const twoStepEnableSchema = z.object({ code: appCode });
/** The code only where two-step login is on. */
export const deleteAccountSchema = z.object({ password: currentPassword, code: anyCode.or(z.literal('')).default('') });
export const twoStepConfirmSchema = z.object({ password: currentPassword, code: anyCode });
export interface TwoStepState { enabled: boolean; since: string | null; codesLeft: number; required: boolean }

// --- Roles of a workspace ---

/** What a right needs to be of any use. */
const NEEDS: Partial<Record<Permission, Permission>> = {
  'members.invite': 'members.read', 'members.manage': 'members.read', 'billing.manage': 'billing.read', 'knowledge.manage': 'knowledge.use', 'agents.manage': 'agents.use',
  'whatsapp.manage': 'whatsapp.use', 'workflows.manage': 'workflows.use', 'integrations.manage': 'workflows.use',
};
export const withNeeds = (permissions: readonly Permission[]): Permission[] => {
  const all = new Set<Permission>(['org.read', 'members.read', ...permissions]);
  for (const p of permissions) if (NEEDS[p]) all.add(NEEDS[p]);
  return PERMISSIONS.filter((p) => all.has(p));
};
export const roleSchema = z.object({ name: z.string().trim().min(1, 'required').max(40, 'tooLong'), permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length).transform(withNeeds) });
export const MAX_ROLES = 20;
/** `id` is the key of a built-in role, or the id of one that the workspace made. */
export interface RoleItem { id: string; name: string | null; builtIn: boolean; permissions: Permission[]; members: number; /** Whether the caller may give it to somebody. */ canGive: boolean }
export interface RoleList { roles: RoleItem[]; /** Whether the plan includes own roles. */ allowed: boolean }

// --- Activity ---

export const AUDIT_AREAS = ['org', 'member', 'billing', 'credits', 'chat', 'knowledge', 'agent', 'whatsapp', 'workflow', 'integration', 'assistant', 'user', 'admin', 'support'] as const;
export type AuditArea = (typeof AUDIT_AREAS)[number];
/** Areas that only the platform's own log has. */
export const PLATFORM_AREAS: readonly AuditArea[] = ['user', 'admin', 'support'];
const day = z.iso.date('invalid').optional();
export const auditFilterSchema = z.object({ area: z.enum(AUDIT_AREAS).optional(), person: z.uuid().optional(), q: z.string().trim().max(100).default(''), from: day, to: day });
export const auditListSchema = auditFilterSchema.extend({ cursor: z.uuid().optional() });
export interface AuditItem { id: string; action: string; actorName: string | null; metadata: Record<string, string>; ip: string | null; at: string; workspace: string | null }

// --- Support ---

const text = z.string().trim().min(1, 'required').max(5000, 'tooLong');
export const ticketSchema = z.object({ organizationId: z.uuid(), subject: z.string().trim().min(1, 'required').max(150, 'tooLong'), body: text });
export const ticketMessageSchema = z.object({ body: text });
export const ticketListSchema = z.object({ status: z.enum(['OPEN', 'ANSWERED', 'CLOSED']).optional(), cursor: z.uuid().optional() });
export type TicketStatus = 'OPEN' | 'ANSWERED' | 'CLOSED';
export interface TicketItem { id: string; subject: string; status: TicketStatus; at: string; /** Staff only. */ from?: { name: string; email: string; workspace: string; userId: string; workspaceId: string } }
export interface TicketDetail extends TicketItem { messages: { id: string; staff: boolean; author: string | null; body: string; at: string }[] }

// --- Administration ---

export const userListSchema = z.object({ q: z.string().trim().max(100).default(''), filter: z.enum(['all', 'staff', 'suspended', 'unconfirmed']).default('all'), cursor: z.uuid().optional() });
export const suspendSchema = z.object({ reason: z.string().trim().min(1, 'required').max(300, 'tooLong') });
export const staffRoleSchema = z.object({ role: z.enum(PLATFORM_ROLES) });
export const adminUsageSchema = z.object({ days: z.coerce.number().int().min(7).max(90).default(30) });
export interface AdminUser { id: string; name: string; email: string; role: PlatformRole; confirmed: boolean; suspended: boolean; twoStep: boolean; createdAt: string; lastSeenAt: string | null; workspaces: number }
export interface AdminUserDetail extends AdminUser { locale: Locale; suspendedReason: string | null; sessions: number; memberships: { id: string; name: string; role: string; roleName: string | null; suspended: boolean }[]; activity: AuditItem[] }
export interface AdminWorkspaceDetail {
  id: string; name: string; createdAt: string; suspendedAt: string | null; suspendedReason: string | null; members: { userId: string; name: string; email: string; role: string; roleName: string | null }[];
  counts: { agents: number; activeWorkflows: number; documents: number; whatsapp: number; media: number }; storageBytes: number; credits30: number; requests30: number;
}
export interface AdminOverview {
  users: { total: number; new30: number; active7: number; suspended: number }; workspaces: { total: number; paying: number; suspended: number };
  signups: { date: string; users: number }[]; todo: { tickets: number; transfers: number; payments: number; errors: number; incidents: number; failed24: number; quietQueues: number };
  setup: { ai: boolean; email: boolean; payments: boolean; prices: boolean; storage: boolean; twoStep: boolean };
}
export interface AdminUsage {
  days: { date: string; credits: number; costUsd: number }[]; requests: number; failed: number; credits: number; costUsd: number; creditsPerUsd: number;
  byModule: { module: string; credits: number; costUsd: number }[]; byModel: { model: string; requests: number; failed: number; credits: number; costUsd: number }[]; byWorkspace: { id: string; name: string; credits: number; costUsd: number }[];
}
export interface AdminJobs {
  database: number | null; redis: number | null; queues: { name: string; waiting: number; active: number; delayed: number; workers: number; oldestSec: number | null; ok: boolean }[];
  failures: { area: string; workspace: string | null; code: string | null; detail: string | null; at: string }[]; connections: { workspace: string; name: string; status: string; error: string | null }[];
}

/** "Chrome, Windows" from a user-agent string; null when it is not recognized. */
export function deviceName(ua: string | null): string | null {
  const browser = /(Edg|OPR|Firefox|Chrome|Safari)\//.exec(ua ?? '')?.[1], system = /(Windows|Android|iPhone|iPad|Mac OS|Linux)/.exec(ua ?? '')?.[1];
  return [browser && ({ Edg: 'Edge', OPR: 'Opera' }[browser] ?? browser), system && ({ 'Mac OS': 'macOS' }[system] ?? system)].filter(Boolean).join(', ') || null;
}
export const announcementFor = (a: PlatformSettings['announcement'], locale: Locale) => (a.on ? a[locale] || LOCALES.map((l) => a[l]).find(Boolean) || null : null);
