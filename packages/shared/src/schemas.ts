import { z } from 'zod';
import { AGENT_AVATARS, AGENT_TOOLS, IMAGE_OPERATIONS, LOCALES, MAX_IMAGES, MAX_SCENES, MAX_FILES_PER_MESSAGE, ROLE_KEYS, MEDIA_STYLES, SHARE_ACCESS, VISIBILITIES, WA_TEMPLATE_CATEGORIES, type MediaStyle } from './domain.js';

// Messages are translation keys, so the web form and the API reject input with the same localized text.
const email = z.string().trim().toLowerCase().max(254, 'tooLong').pipe(z.email('email'));
const name = z.string().trim().min(1, 'required').max(80, 'tooLong');
const password = z.string().min(10, 'passwordShort').max(128, 'tooLong');
const token = z.string().min(20).max(200);

export const registerSchema = z.object({ name, email, password, locale: z.enum(LOCALES).default('en') });
export const loginSchema = z.object({ email, password: z.string().min(1, 'required').max(128, 'tooLong') });
export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({ token, password });
export const tokenSchema = z.object({ token });
export const emailCodeSchema = z.object({ code: z.string().max(20).transform((v) => v.replace(/[\s-]/g, '')).pipe(z.string().regex(/^\d{6}$/, 'emailCode')) });
export const sendCodeSchema = z.object({ /** Also when an earlier code still works. */ again: z.boolean().default(false) });
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1, 'required').max(128, 'tooLong'), newPassword: password });
export const setPasswordSchema = z.object({ newPassword: password });
export const updateProfileSchema = z.object({ name: name.optional(), locale: z.enum(LOCALES).optional(), chatInstructions: z.string().trim().max(4000, 'tooLong').nullable().optional() });
export const organizationSchema = z.object({ name });
/** A built-in role by its key, or one of the workspace by its id. */
const roleRef = z.union([z.enum(ROLE_KEYS), z.uuid()]);
export const inviteSchema = z.object({ email, role: roleRef });
export const memberRoleSchema = z.object({ role: roleRef });
export const pageSchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const content = z.string().trim().min(1, 'required').max(100_000, 'tooLong');
export const createConversationSchema = z.object({ folderId: z.uuid().nullable().optional() });
export const updateConversationSchema = z.object({
  title: name.optional(), folderId: z.uuid().nullable().optional(), modelId: z.uuid().optional(),
  instructions: z.string().trim().max(4000, 'tooLong').nullable().optional(), activeLeafId: z.uuid().optional(),
});
export const sendMessageSchema = z.object({
  content, modelId: z.uuid(), attachmentIds: z.array(z.uuid()).max(MAX_FILES_PER_MESSAGE).default([]),
  /** Set when editing: the message the new version follows (null for the first). Left out, the message goes at the end. */
  parentId: z.uuid().nullable().optional(),
});
export const regenerateSchema = z.object({ modelId: z.uuid() });
export const conversationListSchema = pageSchema.extend({ q: z.string().trim().max(200).optional(), folderId: z.uuid().optional() });
export const exportSchema = z.object({ format: z.enum(['md', 'json']) });
export const shareSchema = z.object({ access: z.enum(SHARE_ACCESS) });
export const usageSchema = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

const whole = (min: number, max: number) => z.coerce.number({ error: 'invalid' }).int('invalid').min(min, 'invalid').max(max, 'invalid');
const visibility = z.enum(VISIBILITIES);
export const knowledgeBaseSchema = z.object({
  name, description: z.string().trim().max(500, 'tooLong').default(''),
  chunkSize: whole(300, 4000).default(1500), chunkOverlap: whole(0, 1000).default(200),
}).refine((v) => v.chunkOverlap * 2 <= v.chunkSize, { path: ['chunkOverlap'], message: 'overlapTooBig' });
export const websiteSchema = z.object({ url: z.string().trim().max(2000, 'tooLong').transform((v) => (/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`)).pipe(z.url({ protocol: /^https?$/, hostname: /\./, error: 'url' })), visibility: visibility.default('WORKSPACE') });
export const documentUpdateSchema = z.object({ visibility });
export const uploadOptionsSchema = z.object({ visibility: visibility.default('WORKSPACE') });
export const knowledgeSearchSchema = z.object({
  query: z.string().trim().min(1, 'required').max(1000, 'tooLong'), limit: whole(1, 20).default(8),
  source: z.enum(['FILE', 'WEBSITE']).optional(), documentIds: z.array(z.uuid()).max(50).optional(),
});

export const agentConfigSchema = z.object({
  instructions: z.string().trim().min(1, 'required').max(12_000, 'tooLong'),
  modelId: z.uuid('required'),
  temperature: z.number().min(0).max(2).nullable().default(null),
  language: z.enum(['auto', ...LOCALES]).default('auto'),
  knowledgeBaseIds: z.array(z.uuid()).max(10).default([]),
  tools: z.array(z.enum(AGENT_TOOLS)).max(AGENT_TOOLS.length).default([]).transform((v) => [...new Set(v)]),
  /** The only servers the API tool may call. */
  apiHosts: z.array(z.string().trim().toLowerCase().max(253).regex(/^(?!.*\.\.)[a-z0-9.-]+\.[a-z][a-z0-9-]*$/, 'host')).max(10).default([]),
  delegateIds: z.array(z.uuid()).max(5).default([]),
  approveAll: z.boolean().default(false),
  maxSteps: whole(1, 20).default(8), timeoutSec: whole(30, 600).default(180), maxCredits: whole(1, 1000).default(50),
}).refine((v) => !v.tools.includes('api') || v.apiHosts.length > 0, { path: ['apiHosts'], message: 'required' });
export const agentSchema = z.object({
  name, description: z.string().trim().max(300, 'tooLong').default(''), avatar: z.enum(AGENT_AVATARS).default('bot'), visibility: visibility.default('PRIVATE'), config: agentConfigSchema,
});
export const agentUpdateSchema = agentSchema.partial();
export const executeAgentSchema = z.object({ input: z.string().trim().min(1, 'required').max(20_000, 'tooLong'), threadId: z.uuid().optional() });
export const decideSchema = z.object({ approve: z.array(z.uuid()).max(20).default([]), decline: z.array(z.uuid()).max(20).default([]) });
export const executionListSchema = z.object({ threadId: z.uuid().optional() });
export const embeddingModelSchema = z.object({ model: z.string().trim().min(3).max(200) });

const mediaPrompt = z.string().trim().max(4000, 'tooLong');
const option = z.string().max(20).optional();
const style = z.enum(Object.keys(MEDIA_STYLES) as [MediaStyle, ...MediaStyle[]]).nullable().default(null);
export const imageSchema = z.object({
  modelId: z.uuid(), operation: z.enum(IMAGE_OPERATIONS).default('CREATE'), prompt: mediaPrompt.default(''), avoid: z.string().trim().max(500, 'tooLong').default(''), style,
  count: whole(1, MAX_IMAGES).default(1), aspectRatio: option, resolution: option, quality: option, transparent: z.boolean().default(false), referenceIds: z.array(z.uuid()).max(8).default([]),
}).refine((v) => v.prompt || ['VARIATION', 'BACKGROUND', 'ENLARGE'].includes(v.operation), { path: ['prompt'], message: 'required' })
  .refine((v) => v.operation === 'CREATE' || v.referenceIds.length > 0, { path: ['referenceIds'], message: 'required' });
export const videoSchema = z.object({
  modelId: z.uuid(), prompt: mediaPrompt.min(1, 'required'), avoid: z.string().trim().max(500, 'tooLong').default(''), style, duration: z.number().int().min(1).max(60), aspectRatio: option, resolution: option, audio: z.boolean().default(false),
  firstFrameId: z.uuid().nullable().default(null), lastFrameId: z.uuid().nullable().default(null), referenceIds: z.array(z.uuid()).max(4).default([]),
  scene: z.object({ storyboardId: z.uuid(), sceneId: z.uuid() }).nullable().default(null),
}).refine((v) => !v.lastFrameId || v.firstFrameId, { path: ['firstFrameId'], message: 'required' });
export const estimateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('IMAGE'), modelId: z.uuid(), count: whole(1, MAX_IMAGES), resolution: option, quality: option, references: whole(0, 8).default(0) }),
  z.object({ kind: z.literal('VIDEO'), modelId: z.uuid(), duration: whole(1, 60), resolution: option, aspectRatio: option, audio: z.boolean(), frames: whole(0, 2).default(0), references: whole(0, 4).default(0) }),
]);
export const assetListSchema = pageSchema.extend({ kind: z.enum(['IMAGE', 'VIDEO']).optional(), favorite: z.literal('true').optional(), uploads: z.literal('true').optional(), folderId: z.uuid().optional(), q: z.string().trim().max(200).optional() });
export const assetUpdateSchema = z.object({ name: name.optional(), isFavorite: z.boolean().optional(), folderId: z.uuid().nullable().optional() });
export const characterSchema = z.object({ name, description: z.string().trim().max(500, 'tooLong').default(''), assetId: z.uuid('required') });
export const enhanceSchema = z.object({ prompt: mediaPrompt.min(1, 'required'), kind: z.enum(['IMAGE', 'VIDEO']) });
export const storyboardCreateSchema = z.object({ idea: z.string().trim().min(1, 'required').max(4000, 'tooLong'), scenes: whole(2, MAX_SCENES).default(4) });
export const storyboardSchema = z.object({
  title: name, scenes: z.array(z.object({ id: z.uuid(), title: z.string().trim().max(120), prompt: mediaPrompt, characterIds: z.array(z.uuid()).max(4).default([]) })).max(MAX_SCENES),
});

// --- WhatsApp ---
export const waConnectSchema = z.object({
  accessToken: z.string().trim().min(20, 'required').max(1000, 'tooLong'), appSecret: z.string().trim().regex(/^[0-9a-f]{32}$/i, 'appSecret'), wabaId: z.string().trim().regex(/^\d{5,30}$/, 'invalid').or(z.literal('')).default(''),
  /** The person agreed that messages stop going to the system that receives them now. */
  replace: z.boolean().default(false),
});
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'invalid');
const isTimezone = (v: string) => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } };
const autoText = z.string().trim().max(1000, 'tooLong');
export const waSettingsSchema = z.object({
  aiWhen: z.enum(['ALWAYS', 'OPEN', 'CLOSED']).default('ALWAYS'), useHours: z.boolean().default(false), timezone: z.string().max(60).refine(isTimezone, 'invalid').default('Asia/Colombo'),
  hours: z.array(z.object({ open: time, close: time }).refine((h) => h.open < h.close, { path: ['close'], message: 'invalid' }).nullable()).length(7).default(() => Array.from({ length: 7 }, (_, i) => (i < 5 ? { open: '09:00', close: '17:00' } : null))),
  welcome: autoText.default(''), away: autoText.default('Thank you for your message. We are closed now and will reply when we open.'), handover: autoText.default('Thank you. A member of our team will reply to you here.'),
  dailyCredits: whole(1, 100_000).default(300),
});
export const waNumberSchema = z.object({ agentId: z.uuid().nullable(), settings: waSettingsSchema });
export const waRegisterSchema = z.object({ pin: z.string().trim().regex(/^\d{6}$/, 'pin') });
/** Digits with country code. A Sri Lankan number may be written the local way, 077 123 4567. */
export const waPhone = z.string().trim().transform((v) => v.replace(/[^\d]/g, '').replace(/^00/, '').replace(/^0(?=\d{9}$)/, '94')).pipe(z.string().regex(/^[1-9]\d{7,14}$/, 'phone'));
const tags = z.array(z.string().trim().min(1).max(30)).max(20).transform((v) => [...new Set(v)]);
export const waContactSchema = z.object({ phone: waPhone, name, email: z.email('email').or(z.literal('')).default(''), notes: z.string().trim().max(2000, 'tooLong').default(''), tags: tags.default([]), optIn: z.boolean().default(false), optInSource: z.string().trim().max(200, 'tooLong').default('') })
  .refine((v) => !v.optIn || v.optInSource, { path: ['optInSource'], message: 'required' });
export const waContactUpdateSchema = z.object({ name: name.optional(), email: z.email('email').or(z.literal('')).optional(), notes: z.string().trim().max(2000, 'tooLong').optional(), tags: tags.optional(), optIn: z.boolean().optional(), optInSource: z.string().trim().max(200, 'tooLong').optional() })
  .refine((v) => !v.optIn || v.optInSource, { path: ['optInSource'], message: 'required' });
export const waContactListSchema = pageSchema.extend({ q: z.string().trim().max(100).optional(), tag: z.string().trim().max(30).optional() });
export const waInboxSchema = pageSchema.extend({ view: z.enum(['open', 'needsPerson', 'mine', 'closed']).default('open'), q: z.string().trim().max(100).optional() });
const waParams = z.array(z.string().trim().min(1, 'required').max(1000, 'tooLong')).max(20).default([]);
export const waSendSchema = z.union([
  z.object({ conversationId: z.uuid(), text: z.string().trim().min(1, 'required').max(4096, 'tooLong') }),
  z.object({ conversationId: z.uuid(), templateId: z.uuid(), params: waParams }),
  z.object({ contactId: z.uuid(), numberId: z.uuid(), templateId: z.uuid(), params: waParams }),
]);
export const waConversationUpdateSchema = z.object({ handler: z.enum(['AI', 'PERSON']).optional(), assignedToId: z.uuid().nullable().optional(), isClosed: z.boolean().optional() });
export const waTemplateSchema = z.object({
  connectionId: z.uuid(), name: z.string().trim().regex(/^[a-z][a-z0-9_]{2,100}$/, 'templateName'), language: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, 'invalid'), category: z.enum(WA_TEMPLATE_CATEGORIES),
  body: z.string().trim().min(1, 'required').max(1024, 'tooLong'), footer: z.string().trim().max(60, 'tooLong').default(''), examples: z.array(z.string().trim().min(1, 'required').max(200, 'tooLong')).max(10).default([]),
}).superRefine((v, c) => {
  const blanks = [...v.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  if (/^\{\{|\}\}$/.test(v.body) || new Set(blanks).size !== blanks.length || blanks.some((n, i) => n !== i + 1)) c.addIssue({ code: 'custom', path: ['body'], message: 'templateBlanks' });
  if (v.examples.length !== blanks.length) c.addIssue({ code: 'custom', path: ['examples'], message: 'required' });
});
export const waAnalyticsSchema = z.object({ days: z.coerce.number().pipe(z.union([z.literal(7), z.literal(30), z.literal(90)])).default(7) });

export const providerKeySchema = z.object({ apiKey: z.string().trim().min(10, 'required').max(500, 'tooLong') });
export const emailSettingsSchema = z.object({
  /** Left empty to keep the saved key. */
  apiKey: z.string().trim().max(500, 'tooLong').refine((v) => !v || v.length >= 10, 'invalid').default(''),
  // Goes into the From header, so nothing that could end the name or start another address.
  fromName: z.string().trim().min(1, 'required').max(60, 'tooLong').regex(/^[^<>"\\,;:@\p{Cc}]+$/u, 'invalid'),
  fromAddress: z.string().trim().toLowerCase().min(1, 'required').pipe(z.email('email')),
});
export const adminModelsSchema = z.object({ q: z.string().trim().max(200).optional(), enabled: z.enum(['true', 'false']).optional() });
export const updateModelSchema = z.object({ isEnabled: z.boolean().optional(), isDefault: z.literal(true).optional() });
export const aiSettingsInputSchema = z.object({
  creditsPerUsd: z.coerce.number({ error: 'invalid' }).int('invalid').min(1, 'invalid').max(1_000_000, 'invalid'),
  marginPercent: z.coerce.number({ error: 'invalid' }).min(0, 'invalid').max(1000, 'invalid'),
  maxOutputTokens: z.coerce.number({ error: 'invalid' }).int('invalid').min(256, 'invalid').max(64_000, 'invalid'),
  allowDataCollection: z.boolean(),
});

export type RegisterInput = z.input<typeof registerSchema>;
export type LoginInput = z.input<typeof loginSchema>;
export type ForgotPasswordInput = z.input<typeof forgotPasswordSchema>;
export type ChangePasswordInput = z.input<typeof changePasswordSchema>;
export type OrganizationInput = z.input<typeof organizationSchema>;
export type InviteInput = z.input<typeof inviteSchema>;
