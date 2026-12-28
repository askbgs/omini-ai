import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderEmail, type EmailMessage, type Env } from '@omniai/shared/server';
import { UnrecoverableError } from 'bullmq';

export async function deliverEmail(env: Env, message: EmailMessage, idempotencyKey: string, http: typeof fetch = fetch): Promise<void> {
  const mail = renderEmail(message);
  if (env.EMAIL_TRANSPORT === 'file') {
    await mkdir(env.EMAIL_OUTBOX_DIR, { recursive: true });
    await writeFile(join(env.EMAIL_OUTBOX_DIR, `${idempotencyKey}.json`), JSON.stringify({ to: message.to, ...mail }, null, 2));
    return;
  }
  if (env.EMAIL_TRANSPORT === 'disabled') return;

  const response = await http('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.EMAIL_PROVIDER_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [message.to], subject: mail.subject, html: mail.html, text: mail.text }),
    signal: AbortSignal.timeout(15_000),
  });
  if (response.ok) return;
  const reason = `email provider returned ${response.status}`;
  // Bad key, bad address or unverified domain: retrying cannot help.
  if (response.status >= 400 && response.status < 500 && response.status !== 429) throw new UnrecoverableError(reason);
  throw new Error(reason);
}
