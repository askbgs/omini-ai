import { z } from 'zod';
import { LOCALES, MAX_FILES_PER_MESSAGE, ROLE_KEYS, SHARE_ACCESS } from './domain.js';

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
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1, 'required').max(128, 'tooLong'), newPassword: password });
export const updateProfileSchema = z.object({ name: name.optional(), locale: z.enum(LOCALES).optional(), chatInstructions: z.string().trim().max(4000, 'tooLong').nullable().optional() });
export const organizationSchema = z.object({ name });
export const inviteSchema = z.object({ email, role: z.enum(ROLE_KEYS) });
export const memberRoleSchema = z.object({ role: z.enum(ROLE_KEYS) });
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
