import { z } from 'zod';
import { LOCALES, ROLE_KEYS } from './domain.js';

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
export const updateProfileSchema = z.object({ name: name.optional(), locale: z.enum(LOCALES).optional() });
export const organizationSchema = z.object({ name });
export const inviteSchema = z.object({ email, role: z.enum(ROLE_KEYS) });
export const memberRoleSchema = z.object({ role: z.enum(ROLE_KEYS) });
export const pageSchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type RegisterInput = z.input<typeof registerSchema>;
export type LoginInput = z.input<typeof loginSchema>;
export type ForgotPasswordInput = z.input<typeof forgotPasswordSchema>;
export type ChangePasswordInput = z.input<typeof changePasswordSchema>;
export type OrganizationInput = z.input<typeof organizationSchema>;
export type InviteInput = z.input<typeof inviteSchema>;
