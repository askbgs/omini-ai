export const LOCALES = ['en', 'ta', 'si'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

export const ROLE_KEYS = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const PERMISSIONS = [
  'org.read', 'org.update', 'members.read', 'members.invite', 'members.manage', 'billing.read', 'billing.manage', 'audit.read', 'chat.use',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Every error the API can return. The web app has a translation for each one. */
export const ERROR_CODES = [
  'VALIDATION_FAILED', 'UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND', 'RATE_LIMITED', 'INTERNAL', 'BAD_ORIGIN',
  'EMAIL_TAKEN', 'INVALID_CREDENTIALS', 'ACCOUNT_SUSPENDED', 'TOKEN_INVALID', 'EMAIL_DISABLED', 'WRONG_PASSWORD',
  'ALREADY_MEMBER', 'ALREADY_INVITED', 'INVITATION_EMAIL_MISMATCH', 'MEMBER_LIMIT_REACHED', 'LAST_OWNER', 'INSUFFICIENT_CREDITS',
  'SERVICE_UNAVAILABLE',
  'AI_NOT_CONFIGURED', 'AI_UNAVAILABLE', 'AI_BALANCE_LOW', 'AI_BUSY', 'AI_REJECTED', 'MODEL_UNAVAILABLE', 'MODEL_NO_IMAGES', 'CONTEXT_TOO_LONG', 'GENERATION_RUNNING',
  'FILE_TOO_LARGE', 'FILE_UNSUPPORTED', 'FILE_UNREADABLE', 'ENCRYPTION_NOT_CONFIGURED',
  'EMAIL_KEY_INVALID', 'EMAIL_DOMAIN_UNVERIFIED', 'EMAIL_TEST_ONLY', 'EMAIL_REJECTED', 'EMAIL_UNREACHABLE',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const MILLICREDITS = 1000;

export interface MeResponse {
  user: { id: string; email: string; name: string; emailVerified: boolean; locale: Locale; platformRole: 'USER' | 'SUPPORT' | 'ADMIN'; chatInstructions: string | null };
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

// --- Chat ---
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_FILES_PER_MESSAGE = 5;
export const FILE_EXTENSIONS = ['pdf', 'docx', 'xlsx', 'csv', 'txt', 'md', 'json', 'png', 'jpg', 'jpeg', 'webp', 'gif'] as const;

export interface ChatModel {
  id: string; name: string; maker: string; contextWindow: number; vision: boolean; reasoning: boolean; isDefault: boolean;
  /** Credits per million tokens, margin included. */
  inputCredits: number; outputCredits: number;
}
export type MessageStatus = 'STREAMING' | 'COMPLETE' | 'STOPPED' | 'FAILED';
export interface AttachmentItem { id: string; name: string; kind: 'DOCUMENT' | 'IMAGE'; size: number; truncated: boolean }
export interface ChatMessageItem {
  id: string; parentId: string | null; role: 'USER' | 'ASSISTANT'; content: string; status: MessageStatus; errorCode: ErrorCode | null;
  modelName: string | null; credits: number | null; attachments: AttachmentItem[]; createdAt: string;
}
export interface ConversationItem { id: string; title: string; folderId: string | null; lastMessageAt: string }
export interface ConversationDetail extends ConversationItem {
  modelId: string | null; instructions: string | null; activeLeafId: string | null; share: { access: ShareAccess; createdAt: string } | null; messages: ChatMessageItem[];
}
export interface FolderItem { id: string; name: string }
export const SHARE_ACCESS = ['WORKSPACE', 'LINK'] as const;
export type ShareAccess = (typeof SHARE_ACCESS)[number];
export interface SharedConversation { title: string; messages: Pick<ChatMessageItem, 'id' | 'role' | 'content' | 'modelName'>[] }

/** Server-sent events while a reply is written. */
export type ChatStreamEvent =
  | { type: 'start'; userMessageId: string; assistantMessageId: string; trimmed: boolean }
  | { type: 'thinking' }
  | { type: 'text'; text: string }
  | { type: 'end'; status: Exclude<MessageStatus, 'STREAMING'>; errorCode: ErrorCode | null };

export interface UsageByModel { model: string; requests: number; inputTokens: number; outputTokens: number; credits: number }

// --- Platform administration ---
export interface AdminAiOverview {
  provider: { name: string; keySource: 'saved' | 'environment' | null; keyHint: string | null; encryptionReady: boolean; lastSyncedAt: string | null; lastError: string | null };
  settings: AiSettingsInput;
  /** Models OpenRouter refused in the last day for lack of money, and that have not answered since. */
  balanceLow: { models: string[]; at: string } | null;
  health: { requests: number; failed: number; medianFirstTokenMs: number | null; costUsd: number; creditsCharged: number };
}
export interface AdminEmailOverview {
  source: 'saved' | 'environment' | null;
  keyHint: string | null;
  fromName: string;
  fromAddress: string;
  /** The sender is Resend's shared test address, which only reaches the owner of the Resend account. */
  testOnly: boolean;
  encryptionReady: boolean;
}
export interface AdminModelItem {
  id: string; externalId: string; name: string; contextWindow: number; inputUsdPerMillion: number; outputUsdPerMillion: number;
  vision: boolean; tools: boolean; reasoning: boolean; isEnabled: boolean; isDefault: boolean; removed: boolean;
}
export interface AiSettingsInput { creditsPerUsd: number; marginPercent: number; maxOutputTokens: number; allowDataCollection: boolean }
