import { UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '@omniai/shared/server';
import { encryptSecret } from '@omniai/ai';
import { EMAIL_SECRET_CONTEXT } from '@omniai/shared/server';
import { deliverEmail } from './email.js';

const env = { EMAIL_TRANSPORT: 'resend', EMAIL_PROVIDER_API_KEY: 'k', EMAIL_FROM: 'OmniAI <hi@x.lk>' } as Env;
const message = { to: 'a@b.lk', locale: 'ta', template: 'reset', vars: { name: 'Nila', url: 'https://x.lk/r' } } as const;
const reply = (status: number) => vi.fn<typeof fetch>(async () => new Response('{}', { status }));

describe('deliverEmail', () => {
  it('sends once per idempotency key', async () => {
    const http = reply(200);
    await deliverEmail(env, null, message, 'reset-1', http);
    expect((http.mock.calls[0]![1]!.headers as Record<string, string>)['idempotency-key']).toBe('reset-1');
  });
  it('retries outages and rate limits', async () => {
    for (const status of [429, 500, 503]) {
      const error = await deliverEmail(env, null, message, 'x', reply(status)).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(UnrecoverableError);
    }
  });
  it('gives up at once on permanent errors', async () => {
    await expect(deliverEmail(env, null, message, 'x', reply(422))).rejects.toBeInstanceOf(UnrecoverableError);
  });
  it('prefers the account saved by an administrator, even when the environment has email off', async () => {
    const key = Buffer.alloc(32, 1).toString('base64');
    const saved = { fromName: 'OmniAI', fromAddress: 'hi@saved.lk', hint: '…', ciphertext: encryptSecret('re_saved', key, EMAIL_SECRET_CONTEXT) };
    const http = reply(200);
    await deliverEmail({ EMAIL_TRANSPORT: 'disabled', AI_ENCRYPTION_KEY: key } as Env, saved, message, 'x', http);
    const init = http.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer re_saved');
    expect(JSON.parse(init.body as string).from).toBe('OmniAI <hi@saved.lk>');
  });
});
