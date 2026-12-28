import { z } from 'zod';
import type { ErrorCode } from './domain.js';
import type { renderEmail } from './emails.js';
import type { Env } from './server.js';

/** Row in system_settings. The key is encrypted; `hint` is its last four characters. */
export const EMAIL_SETTING = 'email';
export const EMAIL_SECRET_CONTEXT = 'email:resend';
const savedSchema = z.object({ fromName: z.string(), fromAddress: z.string(), ciphertext: z.string(), hint: z.string() });
export type SavedEmailSettings = z.infer<typeof savedSchema>;
export const readEmailSettings = (value: unknown): SavedEmailSettings | null => (value == null ? null : savedSchema.parse(value));

/** Resend's shared address only delivers to the owner of the Resend account. */
export const isTestSender = (address: string) => /@(.+\.)?resend\.dev>?$/i.test(address.trim());

/**
 * Whether customers can be emailed. With a test sender they cannot, so sign-up and invitations
 * must keep working as if there were no email at all.
 */
export function canEmailCustomers(env: Env, saved: SavedEmailSettings | null): boolean {
  if (saved) return !isTestSender(saved.fromAddress);
  return env.EMAIL_TRANSPORT === 'file' || (env.EMAIL_TRANSPORT === 'resend' && !isTestSender(env.EMAIL_FROM!));
}

export interface ResendAccount { apiKey: string; from: string; baseUrl?: string }

export class EmailError extends Error {
  override readonly name = 'EmailError';
  /** Permanent problems (bad key, unverified domain, bad address) are not worth retrying. */
  constructor(readonly code: ErrorCode, message: string, readonly permanent: boolean) { super(message); }
}

export async function sendWithResend(account: ResendAccount, to: string, mail: ReturnType<typeof renderEmail>, idempotencyKey: string, http: typeof fetch = fetch): Promise<void> {
  let response: Response;
  try {
    response = await http(`${account.baseUrl ?? 'https://api.resend.com'}/emails`, {
      method: 'POST',
      headers: { authorization: `Bearer ${account.apiKey}`, 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
      body: JSON.stringify({ from: account.from, to: [to], subject: mail.subject, html: mail.html, text: mail.text }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new EmailError('EMAIL_UNREACHABLE', `email provider unreachable: ${(error as Error).message}`, false);
  }
  if (response.ok) return;
  const { message = '' } = (await response.json().catch(() => ({}))) as { message?: string };
  const { status } = response;
  if (status === 429 || status >= 500) throw new EmailError('EMAIL_UNREACHABLE', `email provider returned ${status}`, false);
  const code: ErrorCode =
    /testing emails/i.test(message) ? 'EMAIL_TEST_ONLY'
    : /not verified/i.test(message) ? 'EMAIL_DOMAIN_UNVERIFIED'
    : status === 401 || /api key/i.test(message) ? 'EMAIL_KEY_INVALID'
    : 'EMAIL_REJECTED';
  // The provider's own message can name the recipient, so only the code goes into logs.
  throw new EmailError(code, `email provider returned ${status} (${code})`, true);
}
