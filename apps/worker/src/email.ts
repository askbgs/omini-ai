import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decryptSecret } from '@omniai/ai';
import { EMAIL_SECRET_CONTEXT, EmailError, renderEmail, sendWithResend, type EmailMessage, type Env, type SavedEmailSettings } from '@omniai/shared/server';
import { UnrecoverableError } from 'bullmq';

/** The account saved in the admin page wins over the one in the environment. */
export async function deliverEmail(env: Env, saved: SavedEmailSettings | null, message: EmailMessage, idempotencyKey: string, http: typeof fetch = fetch): Promise<void> {
  const mail = renderEmail(message);
  if (!saved && env.EMAIL_TRANSPORT === 'file') {
    await mkdir(env.EMAIL_OUTBOX_DIR, { recursive: true });
    await writeFile(join(env.EMAIL_OUTBOX_DIR, `${idempotencyKey}.json`), JSON.stringify({ to: message.to, ...mail }, null, 2));
    return;
  }
  if (!saved && env.EMAIL_TRANSPORT === 'disabled') return;
  if (saved && !env.AI_ENCRYPTION_KEY) throw new UnrecoverableError('AI_ENCRYPTION_KEY is missing, so the saved email key cannot be read');

  const account = saved
    ? { apiKey: decryptSecret(saved.ciphertext, env.AI_ENCRYPTION_KEY!, EMAIL_SECRET_CONTEXT), from: `${saved.fromName} <${saved.fromAddress}>` }
    : { apiKey: env.EMAIL_PROVIDER_API_KEY!, from: env.EMAIL_FROM! };
  try {
    await sendWithResend({ ...account, baseUrl: env.RESEND_BASE_URL }, message.to, mail, idempotencyKey, http);
  } catch (error) {
    if (error instanceof EmailError && error.permanent) throw new UnrecoverableError(error.message);
    throw error;
  }
}
