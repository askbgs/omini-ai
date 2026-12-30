export const LOCALES = ['en', 'ta', 'si'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

export const ROLE_KEYS = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const PERMISSIONS = [
  'org.read', 'org.update', 'members.read', 'members.invite', 'members.manage', 'billing.read', 'billing.manage', 'audit.read', 'chat.use',
  'knowledge.use', 'knowledge.manage', 'agents.use', 'agents.manage', 'media.use', 'whatsapp.use', 'whatsapp.manage',
  'workflows.use', 'workflows.manage', 'integrations.manage', 'assistant.use',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Every error the API can return. The web app has a translation for each one. */
export const ERROR_CODES = [
  'VALIDATION_FAILED', 'UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND', 'RATE_LIMITED', 'INTERNAL', 'BAD_ORIGIN',
  'EMAIL_TAKEN', 'INVALID_CREDENTIALS', 'ACCOUNT_SUSPENDED', 'TOKEN_INVALID', 'EMAIL_DISABLED', 'EMAIL_NOT_CONFIRMED', 'EMAIL_CODE', 'EMAIL_CODE_EXPIRED', 'GOOGLE_LOGIN', 'GOOGLE_PASSWORD', 'PASSWORD_MISSING', 'LOGIN_AGAIN', 'WRONG_PASSWORD',
  'ALREADY_MEMBER', 'ALREADY_INVITED', 'INVITATION_EMAIL_MISMATCH', 'MEMBER_LIMIT_REACHED', 'LAST_OWNER', 'INSUFFICIENT_CREDITS',
  'SERVICE_UNAVAILABLE',
  'AI_NOT_CONFIGURED', 'AI_UNAVAILABLE', 'AI_BALANCE_LOW', 'AI_BUSY', 'AI_REJECTED', 'MODEL_UNAVAILABLE', 'MODEL_NO_IMAGES', 'CONTEXT_TOO_LONG', 'GENERATION_RUNNING',
  'FILE_TOO_LARGE', 'FILE_UNSUPPORTED', 'FILE_UNREADABLE', 'ENCRYPTION_NOT_CONFIGURED',
  'EMAIL_KEY_INVALID', 'EMAIL_DOMAIN_UNVERIFIED', 'EMAIL_TEST_ONLY', 'EMAIL_REJECTED', 'EMAIL_UNREACHABLE',
  'PAGE_BLOCKED', 'PAGE_UNREACHABLE', 'PAGE_UNSUPPORTED', 'PAGE_TOO_LARGE', 'LIMIT_REACHED',
  'MODEL_NO_TOOLS', 'AGENT_BUSY', 'AGENT_COST_LIMIT', 'AGENT_TIMEOUT', 'APPROVAL_CLOSED', 'VISITOR_LIMIT',
  'STORAGE_NOT_CONFIGURED', 'STORAGE_FULL', 'PICTURE_UNSUPPORTED', 'MEDIA_BUSY', 'MEDIA_NO_REFERENCES', 'MEDIA_LOST', 'PRICE_UNKNOWN',
  'WA_TOKEN_INVALID', 'WA_SECRET_INVALID', 'WA_PERMISSIONS', 'WA_ACCOUNT_UNKNOWN', 'WA_ACCOUNT_IN_USE', 'WA_WEBHOOK_TAKEN', 'WA_WEBHOOK_FAILED', 'WA_REJECTED', 'WA_UNREACHABLE',
  'WA_WINDOW_CLOSED', 'WA_NOT_CONNECTED', 'WA_NO_OPT_IN', 'WA_OPTED_OUT', 'WA_TEMPLATE_NOT_READY', 'CONTACT_EXISTS',
  'WF_NOT_READY', 'WF_CHANGED', 'WF_INACTIVE', 'WF_TOO_MANY_RUNS', 'WF_STEP', 'WF_INTERRUPTED', 'WF_TOO_LARGE', 'WF_TOO_LONG', 'WF_DAY_LIMIT', 'WF_AI_FORMAT', 'WF_NOT_A_LIST', 'WF_AGENT', 'WF_NO_ADDRESS', 'WF_NOT_A_COLLEAGUE', 'WF_NO_CONVERSATION',
  'CONNECTION_MISSING', 'CONNECTION_KEY', 'CONNECTION_PERMISSION', 'CONNECTION_REFUSED', 'CONNECTION_UNREACHABLE', 'CONNECTION_PRIVATE', 'GOOGLE_NOT_READY', 'MICROSOFT_NOT_READY', 'CALENDAR_UNREADABLE', 'ACCOUNT_EXISTS', 'EVENT_GONE', 'PLAN_LIMIT', 'PLAN_VIDEO', 'PLAN_ROLES', 'ROLE_IN_USE', 'ROLE_LIMIT', 'WORKSPACE_SUSPENDED', 'FEATURE_OFF', 'REGISTRATION_CLOSED', 'TWO_STEP_REQUIRED', 'TWO_STEP_CODE', 'TWO_STEP_EXPIRED', 'TWO_STEP_ON', 'TWO_STEP_OFF', 'TWO_STEP_FIRST', 'NOT_YOURSELF', 'LAST_ADMIN', 'ACCOUNT_OWNER', 'NOT_FOR_SALE', 'COUPON_INVALID', 'GATEWAY_NOT_READY', 'GATEWAY_KEY', 'GATEWAY_DOMAIN', 'GATEWAY_REFUSED', 'GATEWAY_UNREACHABLE', 'PROFILE_MISSING', 'PAYMENT_CLOSED', 'TRIAL_USED', 'PLAN_UNCHANGED', 'SPEECH_EMPTY', 'SPEECH_UNAVAILABLE', 'SHEET_NOT_FOUND', 'SHEET_COLUMN', 'SHEET_NO_ROW',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const MILLICREDITS = 1000;

export interface MeResponse {
  user: { id: string; email: string; name: string; emailVerified: boolean; locale: Locale; platformRole: 'USER' | 'SUPPORT' | 'ADMIN'; twoStep: boolean; /** False for people who only sign in with Google. */ hasPassword: boolean; chatInstructions: string | null };
  session: { id: string; shouldRefresh: boolean };
  organizations: { id: string; name: string; role: RoleKey | 'CUSTOM'; roleName: string | null; permissions: Permission[]; suspended: boolean; /** Modules that the platform has switched on for it. */ features: ('chat' | 'agents' | 'images' | 'videos' | 'whatsapp' | 'workflows' | 'assistant' | 'knowledge')[] }[];
  emailEnabled: boolean;
  /** The address has to be confirmed with a code before anything else works. */
  mustConfirmEmail: boolean;
  announcement: string | null;
  /** Staff who have to set up two-step login before they may go on. */
  twoStepMissing: boolean;
}

export interface DeleteAccountPreview { workspaces: { id: string; name: string; fate: 'delete' | 'leave' | 'blocked'; /** A paid plan that ends with it. */ plan: string | null }[]; twoStep: boolean }
/** Seconds until another code can be asked for. */
export interface CodeSent { wait: number }
/** What everybody may see: the pages for visitors need it. */
export interface PlatformPublic { registration: boolean; /** Signing in with Google is switched on. */ google: boolean; seller: { name: string; email: string; city: string; country: string } }

export interface CreditBalance { balance: number; reserved: number; available: number; /** Of the balance: ends with the month of the plan. */ plan: number }

export interface DashboardResponse {
  plan: { key: string; status: string } | null;
  credits: CreditBalance | null;
  members: { count: number; limit: number };
  openInvitations: number;
  activity: ActivityItem[] | null;
}

export interface ActivityItem { id: string; action: string; actorName: string | null; metadata: Record<string, string>; createdAt: string }
export interface MemberItem { id: string; userId: string; name: string; email: string; /** Key of a built-in role, or the id of one of the workspace. */ role: string; roleName: string | null; joinedAt: string }
export interface InvitationItem { id: string; email: string; role: string; roleName: string | null; expiresAt: string }
export interface SessionItem { id: string; userAgent: string | null; ipAddress: string | null; lastSeenAt: string; current: boolean }
export interface NotificationItem { id: string; type: string; params: Record<string, string>; readAt: string | null; createdAt: string }
export interface CreditTransactionItem { id: string; type: string; amount: number; balanceAfter: number; module: string | null; createdAt: string }
export interface Page<T> { items: T[]; nextCursor: string | null }
export interface InvitationPreview { organizationName: string; email: string; role: string; roleName: string | null }

// --- Chat ---
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_FILES_PER_MESSAGE = 5;
export const FILE_EXTENSIONS = ['pdf', 'docx', 'xlsx', 'csv', 'txt', 'md', 'json', 'png', 'jpg', 'jpeg', 'webp', 'gif'] as const;

export interface ChatModel {
  id: string; name: string; maker: string; contextWindow: number; vision: boolean; tools: boolean; reasoning: boolean; isDefault: boolean;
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

export interface UsageReport { byModel: UsageByModel[]; byModule: { module: string; credits: number; requests: number }[]; byProvider: { provider: string; credits: number }[]; /** One entry for each day, oldest first. */ days: { date: string; credits: number }[] }
export interface UsageByModel { model: string; requests: number; inputTokens: number; outputTokens: number; credits: number }

// --- Knowledge ---
export const VISIBILITIES = ['PRIVATE', 'WORKSPACE'] as const;
export type Visibility = (typeof VISIBILITIES)[number];
export type DocumentStatus = 'QUEUED' | 'PROCESSING' | 'READY' | 'FAILED';
export type DocumentSource = 'FILE' | 'WEBSITE';
export const DOCUMENT_EXTENSIONS = ['pdf', 'docx', 'xlsx', 'csv', 'txt', 'md'] as const;
export const MAX_KNOWLEDGE_BASES = 50;
export const MAX_DOCUMENTS = 300;

export interface KnowledgeBaseItem { id: string; name: string; description: string; documents: number; ready: number; mine: boolean; canManage: boolean; updatedAt: string }
export interface KnowledgeBaseDetail extends KnowledgeBaseItem { chunkSize: number; chunkOverlap: number; embeddingModel: string; /** The platform now uses another model; indexing everything again switches to it. */ outdated: boolean }
export interface DocumentItem {
  id: string; name: string; source: DocumentSource; url: string | null; size: number; status: DocumentStatus; errorCode: ErrorCode | null; truncated: boolean;
  visibility: Visibility; chunks: number; credits: number; canManage: boolean; createdAt: string;
}
export interface PassageItem { documentId: string; documentName: string; url: string | null; location: string | null; content: string; similarity: number; wordMatch: boolean }

// --- Agents ---
export const AGENT_AVATARS = ['bot', 'headset', 'book', 'search', 'chart', 'pen', 'store', 'graduation', 'heart', 'compass', 'wrench', 'languages'] as const;
export type AgentAvatar = (typeof AGENT_AVATARS)[number];
/** Tools a person can switch on. Knowledge search and asking other agents switch on when one is chosen. */
export const AGENT_TOOLS = ['web_search', 'web_page', 'calculator', 'memory', 'email', 'api'] as const;
export type AgentTool = (typeof AGENT_TOOLS)[number];
/** What only a personal assistant can use. The ones ending in _change and _send always ask first. */
export type PersonalTool = 'tasks' | 'reminder' | 'calendar' | 'calendar_change' | 'mail' | 'mail_send' | 'documents';
export type StepTool = AgentTool | PersonalTool | 'knowledge' | 'delegate' | 'unknown';
export type RunStatus = 'RUNNING' | 'WAITING_APPROVAL' | 'COMPLETE' | 'STOPPED' | 'FAILED';
export type StepStatus = 'RUNNING' | 'WAITING_APPROVAL' | 'COMPLETE' | 'DENIED' | 'FAILED';

export interface AgentConfig {
  instructions: string; modelId: string; temperature: number | null; language: 'auto' | Locale;
  knowledgeBaseIds: string[]; tools: AgentTool[]; apiHosts: string[]; delegateIds: string[];
  approveAll: boolean; maxSteps: number; timeoutSec: number; maxCredits: number;
}
export interface AgentItem { id: string; name: string; description: string; avatar: AgentAvatar; visibility: Visibility; version: number; mine: boolean; canManage: boolean; creator: string | null; /** Customers can talk to it. */ shared: boolean; updatedAt: string }
export interface AgentDetail extends AgentItem { config: AgentConfig; /** Set when the chosen model can no longer be used. */ modelProblem: 'MODEL_UNAVAILABLE' | 'MODEL_NO_TOOLS' | null }
export interface AgentVersionItem { number: number; createdBy: string; createdAt: string; config: AgentConfig }
export interface RunSource { n: number; title: string; url: string | null; documentId: string | null; location: string | null; similarity: number | null; excerpt: string }
export interface RunStep { id: string; tool: StepTool; input: Record<string, unknown>; output: string | null; status: StepStatus; durationMs: number }
export interface RunItem {
  id: string; threadId: string; version: number; modelName: string; input: string; output: string; sources: RunSource[]; steps: RunStep[];
  status: RunStatus; errorCode: ErrorCode | null; credits: number; inputTokens: number; outputTokens: number; durationMs: number; createdAt: string;
}
export interface ThreadItem { id: string; title: string; runs: number; credits: number; lastRunAt: string; status: RunStatus }
export interface MemoryItem { id: string; content: string; createdAt: string }

/** Server-sent events while an agent works. */
export type AgentRunEvent =
  | { type: 'start'; run: RunItem }
  | { type: 'thinking' }
  | { type: 'text'; text: string }
  /** A tool call began, ended or needs approval. Text streamed before it was a remark, not the answer. */
  | { type: 'step'; step: RunStep }
  | { type: 'end'; run: RunItem };

// --- Images and videos ---
export type MediaKind = 'IMAGE' | 'VIDEO';
export type GenerationStatus = 'QUEUED' | 'SUBMITTING' | 'RUNNING' | 'COMPLETE' | 'FAILED' | 'CANCELLED';
export const IMAGE_OPERATIONS = ['CREATE', 'EDIT', 'VARIATION', 'BACKGROUND', 'ENLARGE'] as const;
export type ImageOperation = (typeof IMAGE_OPERATIONS)[number];
/** Words added to the prompt for each style. English, because every model understands it best. */
export const MEDIA_STYLES = {
  photo: 'Realistic photograph, natural light, fine detail', product: 'Clean product photo on a plain background, soft studio light', poster: 'Bold graphic poster, strong shapes, few colours', illustration: 'Modern flat illustration, clean lines',
  watercolor: 'Watercolour painting on textured paper', render3d: 'Polished 3D render, soft shadows', cinematic: 'Cinematic look, dramatic light, shallow depth of field', sketch: 'Hand-drawn pencil sketch',
} as const;
export type MediaStyle = keyof typeof MEDIA_STYLES;
export const MAX_IMAGES = 4;
export const MAX_SCENES = 12;

export interface ImageOptions { aspectRatios: string[]; resolutions: string[]; qualities: string[]; maxReferences: number; transparent: boolean }
export interface VideoOptions { aspectRatios: string[]; resolutions: string[]; durations: number[]; firstFrame: boolean; lastFrame: boolean; audio: boolean }
export type MediaModelItem = { id: string; name: string; isDefault: boolean } & ({ kind: 'IMAGE'; options: ImageOptions } | { kind: 'VIDEO'; options: VideoOptions });
export interface MediaSetup { storageReady: boolean; /** What a credit is worth, to show prices in dollars too. */ creditsPerUsd: number; models: MediaModelItem[] }

export interface MediaAssetItem {
  id: string; kind: MediaKind; origin: 'GENERATED' | 'UPLOAD'; name: string; mimeType: string; size: number; width: number | null; height: number | null; isFavorite: boolean; folderId: string | null;
  /** Links that work for a limited time. */
  url: string; thumbnailUrl: string | null; downloadUrl: string;
  generationId: string | null; prompt: string | null; modelName: string | null; createdAt: string;
}
export interface GenerationItem {
  id: string; kind: MediaKind; modelId: string | null; modelName: string; prompt: string; params: Record<string, unknown>; status: GenerationStatus; errorCode: ErrorCode | null;
  /** The most it can cost while it runs, and what it did cost afterwards. */
  estimate: number; credits: number; assets: MediaAssetItem[]; createdAt: string; finishedAt: string | null;
}
export interface CharacterItem { id: string; name: string; description: string; asset: MediaAssetItem }
export interface Scene { id: string; title: string; prompt: string; characterIds: string[]; generationId: string | null }
export interface StoryboardItem { id: string; title: string; scenes: number; updatedAt: string }
export interface StoryboardDetail { id: string; title: string; idea: string; scenes: Scene[]; generations: GenerationItem[]; updatedAt: string }

// --- WhatsApp ---
export interface WaHours { open: string; close: string }
export interface WaSettings {
  /** When the assistant answers. Outside these times a person does. */
  aiWhen: 'ALWAYS' | 'OPEN' | 'CLOSED'; useHours: boolean; timezone: string;
  /** Monday first. Null means closed all day. */
  hours: (WaHours | null)[];
  welcome: string; away: string; handover: string; dailyCredits: number;
}
export interface WaNumberItem {
  id: string; connectionId: string; displayNumber: string; name: string; quality: string | null; isRegistered: boolean; agentId: string | null; agentName: string | null; settings: WaSettings; creditsToday: number;
}
export type WaConnectionStatus = 'PENDING' | 'CONNECTED' | 'ERROR' | 'DISCONNECTED';
export interface WaConnectionItem {
  id: string; name: string; wabaId: string; status: WaConnectionStatus; lastError: string | null; tokenExpiresAt: string | null; lastWebhookAt: string | null; webhookUrl: string; verifyToken: string | null; numbers: WaNumberItem[];
}
export type WaMessageStatus = 'RECEIVED' | 'PENDING' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
export interface WaContactItem {
  id: string; phone: string | null; username: string | null; name: string; email: string | null; notes: string; tags: string[]; optedInAt: string | null; optInSource: string | null; optedOutAt: string | null; createdAt: string; conversationId: string | null;
}
export interface WaConversationItem {
  id: string; contact: { id: string; name: string; phone: string | null; username: string | null }; numberId: string; numberName: string; handler: 'AI' | 'PERSON'; isClosed: boolean; needsPerson: boolean; unread: number; preview: string;
  assignedTo: { id: string; name: string } | null; lastMessageAt: string;
}
export interface WaConversationDetail extends Omit<WaConversationItem, 'contact'> { contact: WaContactItem; /** Until when free text may be sent. */ windowEndsAt: string | null; hasAgent: boolean; connected: boolean }
export interface WaMessageItem {
  id: string; direction: 'IN' | 'OUT'; author: 'CUSTOMER' | 'AI' | 'PERSON' | 'AUTO'; userName: string | null; kind: string; text: string; media: { url: string; downloadUrl: string; type: string; name: string | null } | null; mediaMissing: boolean;
  templateName: string | null; status: WaMessageStatus; errorCode: number | null; errorText: string | null; credits: number; sentAt: string;
}
export interface WaTemplateItem { id: string; connectionId: string; name: string; language: string; category: string; status: string; reason: string | null; header: string | null; body: string; footer: string | null; /** How many blanks the body has. */ blanks: number; /** Why it cannot be sent from here, for example a picture in its header. */ sendable: boolean }
export interface WaAnalytics {
  received: number; sentByAi: number; sentByPerson: number; sentAuto: number; failed: number; delivered: number; read: number; conversations: number; newContacts: number; needsPerson: number; credits: number; billable: number;
  /** Middle value, in seconds, from a customer's message to the next answer. */
  answerSeconds: number | null; days: { date: string; received: number; sent: number }[];
}
export const WA_TEMPLATE_CATEGORIES = ['UTILITY', 'MARKETING'] as const;

// --- Platform administration ---
export interface AdminAiOverview {
  provider: { name: string; keySource: 'saved' | 'environment' | null; keyHint: string | null; encryptionReady: boolean; lastSyncedAt: string | null; lastError: string | null };
  settings: AiSettingsInput;
  embedding: { model: string; usdPerMillion: number };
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
export interface EmbeddingModelItem { externalId: string; name: string; usdPerMillion: number; maxTokens: number }
export interface AdminMediaModelItem { id: string; externalId: string; kind: MediaKind; name: string; isEnabled: boolean; isDefault: boolean; removed: boolean; /** Dollars for one ordinary image or a five-second clip. */ exampleUsd: number | null }
export interface AdminModelItem {
  id: string; externalId: string; name: string; contextWindow: number; inputUsdPerMillion: number; outputUsdPerMillion: number;
  vision: boolean; tools: boolean; reasoning: boolean; isEnabled: boolean; isDefault: boolean; removed: boolean;
}
export interface AiSettingsInput { creditsPerUsd: number; marginPercent: number; maxOutputTokens: number; allowDataCollection: boolean }
