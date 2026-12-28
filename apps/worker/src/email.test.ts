import { UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '@omniai/shared/server';
import { deliverEmail } from './email.js';

const env = { EMAIL_TRANSPORT: 'resend', EMAIL_PROVIDER_API_KEY: 'k', EMAIL_FROM: 'OmniAI <hi@x.lk>' } as Env;
const message = { to: 'a@b.lk', locale: 'ta', template: 'reset', vars: { name: 'Nila', url: 'https://x.lk/r' } } as const;
const reply = (status: number) => vi.fn<typeof fetch>(async () => new Response('{}', { status }));

describe('deliverEmail', () => {
  it('sends once per idempotency key', async () => {
    const http = reply(200);
    await deliverEmail(env, message, 'reset-1', http);
    expect((http.mock.calls[0]![1]!.headers as Record<string, string>)['idempotency-key']).toBe('reset-1');
  });
  it('retries outages and rate limits', async () => {
    for (const status of [429, 500, 503]) {
      const error = await deliverEmail(env, message, 'x', reply(status)).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(UnrecoverableError);
    }
  });
  it('gives up at once on permanent errors', async () => {
    await expect(deliverEmail(env, message, 'x', reply(422))).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
