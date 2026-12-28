import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { affordableOutput, aiSettingsSchema, decryptSecret, encryptSecret, estimateTokens, OpenRouterProvider, toMillicredits, type StreamEvent, type TextRequest } from './index.js';

const key = randomBytes(32).toString('base64');
const settings = aiSettingsSchema.parse({});
const request: TextRequest = { model: 'x/y', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], maxOutputTokens: 100, endUser: 'u', allowDataCollection: false };

/** Sends the text in awkward slices, to prove events and UTF-8 letters survive being cut anywhere. */
const stream = (text: string, size = 7) => {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size)); c.close(); } }), { headers: { 'x-generation-id': 'gen-1' } });
};
const collect = async (p: OpenRouterProvider, signal = new AbortController().signal) => {
  const out: StreamEvent[] = [];
  for await (const e of p.streamText(request, signal)) out.push(e);
  return out;
};
const provider = (...responses: (Response | Error)[]) => {
  const http = vi.fn<typeof fetch>(async () => { const r = responses.shift()!; if (r instanceof Error) throw r; return r; });
  return { http, p: new OpenRouterProvider({ apiKey: 'sk-test', fetch: http }) };
};
const err = (status: number, headers = {}) => new Response(JSON.stringify({ error: { code: status, message: 'nope' } }), { status, headers });

describe('secrets', () => {
  it('round-trips, never repeats, and detects tampering, a wrong key or a wrong context', () => {
    const a = encryptSecret('sk-secret', key, 'provider:1');
    expect(a).not.toContain('sk-secret');
    expect(encryptSecret('sk-secret', key, 'provider:1')).not.toBe(a);
    expect(decryptSecret(a, key, 'provider:1')).toBe('sk-secret');
    const parts = a.split('.');
    parts[3] = (parts[3]![0] === 'A' ? 'B' : 'A') + parts[3]!.slice(1);
    expect(() => decryptSecret(parts.join('.'), key, 'provider:1')).toThrow();
    expect(() => decryptSecret(a, randomBytes(32).toString('base64'), 'provider:1')).toThrow();
    expect(() => decryptSecret(a, key, 'provider:2')).toThrow();
  });
});

describe('OpenRouter streaming', () => {
  it('reads text, skips comments, and reports usage and cost', async () => {
    const { p, http } = provider(stream(': OPENROUTER PROCESSING\n\ndata: {"id":"gen-1","choices":[{"delta":{"reasoning":"hm"}}]}\n\ndata: {"choices":[{"delta":{"content":"வணக்கம் "}}]}\n\ndata: {"choices":[{"delta":{"content":"ආයුබෝවන්"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":""},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":9,"cost":0.0012}}\n\ndata: [DONE]\n\n'));
    const events = await collect(p);
    expect(events.filter((e) => e.type === 'text').map((e) => e.text).join('')).toBe('வணக்கம் ආයුබෝවන්');
    expect(events).toContainEqual({ type: 'usage', usage: { inputTokens: 5, outputTokens: 9, costUsd: 0.0012 } });
    expect(events).toContainEqual({ type: 'thinking' });
    const body = JSON.parse(http.mock.calls[0]![1]!.body as string);
    expect(body).toMatchObject({ model: 'x/y', stream: true, max_tokens: 100, provider: { data_collection: 'deny' } });
    expect(body).not.toHaveProperty('models'); // no silent fallback to another model
  });
  it('turns an error inside a 200 stream into an AiError', async () => {
    const { p } = provider(stream('data: {"choices":[{"delta":{"content":"par"}}]}\n\ndata: {"error":{"code":429,"message":"slow down"},"choices":[{"delta":{"content":""},"finish_reason":"error"}]}\n\n'));
    await expect(collect(p)).rejects.toMatchObject({ code: 'AI_BUSY' });
  });
  it('asks again once when a kept connection turns out to be closed', async () => {
    const closed = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_SOCKET' } });
    const good = provider(closed(), Response.json({ data: [] }));
    await good.p.listModels();
    expect(good.http).toHaveBeenCalledTimes(2);
    const dead = provider(closed(), closed());
    await expect(dead.p.listModels()).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect(dead.http).toHaveBeenCalledTimes(2);
  });
  it.each([[401, 'AI_NOT_CONFIGURED', 1], [402, 'AI_BALANCE_LOW', 1], [403, 'AI_REJECTED', 1], [404, 'MODEL_UNAVAILABLE', 1], [429, 'AI_BUSY', 2], [502, 'AI_UNAVAILABLE', 2]])('maps HTTP %i to %s after %i call(s)', async (status, code, calls) => {
    const { p, http } = provider(err(status), err(status));
    await expect(collect(p)).rejects.toMatchObject({ code });
    expect(http).toHaveBeenCalledTimes(calls);
  });
  it('recovers from one connection failure, and does not wait for a long Retry-After', async () => {
    const ok = provider(new Error('ECONNRESET'), stream('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
    expect(await collect(ok.p)).toContainEqual({ type: 'text', text: 'ok' });
    const slow = provider(err(429, { 'retry-after': '60' }));
    await expect(collect(slow.p)).rejects.toMatchObject({ code: 'AI_BUSY' });
  });
  it('stops at once when aborted mid-reply', async () => {
    const hang = new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"a"}}]}\n\n')); } }));
    const abort = new AbortController();
    const seen: string[] = [];
    await expect((async () => {
      for await (const e of provider(hang).p.streamText(request, abort.signal)) if (e.type === 'text') { seen.push(e.text); abort.abort(new Error('stop')); }
    })()).rejects.toThrow('stop');
    expect(seen).toEqual(['a']);
  });
});

it('keeps only text models with a known price', async () => {
  const base = { name: 'M', context_length: 1000, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['tools'] };
  const { p } = provider(Response.json({ data: [
    { ...base, id: 'a/good', pricing: { prompt: '0.00000015', completion: '0.0000006' } },
    { ...base, id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' } },
    { ...base, id: 'a/image', pricing: { prompt: '0', completion: '0' }, architecture: { output_modalities: ['image', 'text'] } },
    { broken: true },
  ] }));
  const models = await p.listModels();
  expect(models).toHaveLength(1);
  expect(models[0]).toMatchObject({ externalId: 'a/good', vision: true, tools: true, reasoning: false });
  expect(models[0]!.inputUsdPerMillion).toBeCloseTo(0.15, 9);
});

describe('pricing', () => {
  it('adds margin and rounds up', () => {
    expect(toMillicredits(0.01, settings)).toBe(12_000n); // 1 cent x 1.2 = 12 credits
    expect(toMillicredits(0.0000001, settings)).toBe(1n);
    expect(toMillicredits(0, settings)).toBe(0n);
  });
  it('never lets a reply cost more than the balance', () => {
    const prices = { inputUsdPerMillion: 3, outputUsdPerMillion: 15 };
    const available = 50_000n;
    const max = affordableOutput(prices, settings, 1000, 4096, available);
    expect(max).toBeGreaterThan(0);
    expect(max).toBeLessThan(4096);
    expect(toMillicredits((1000 * 3 + max * 15) / 1e6, settings)).toBeLessThanOrEqual(available);
    expect(affordableOutput(prices, settings, 1_000_000, 4096, available)).toBe(0);
    expect(affordableOutput({ inputUsdPerMillion: 0, outputUsdPerMillion: 0 }, settings, 1000, 4096, 0n)).toBe(4096);
  });
  it('counts Tamil as heavier than English', () => {
    expect(estimateTokens('வணக்கம்')).toBeGreaterThan(estimateTokens('welcome') * 2);
  });
});
