import { describe, expect, it, vi } from 'vitest';
import { chunkText, OpenRouterProvider, wordsOf, type StreamEvent, type TextRequest } from './index.js';

const options = { size: 300, overlap: 60, mimeType: 'text/plain' };

describe('chunkText', () => {
  it('keeps every word, stays within the size, and overlaps', () => {
    const words = Array.from({ length: 400 }, (_, i) => `word${i}`);
    const chunks = chunkText(words.join(' '), options);
    expect(chunks.every((c) => c.content.length <= 300)).toBe(true);
    const seen = new Set(chunks.flatMap((c) => c.content.split(' ')));
    expect(words.every((w) => seen.has(w))).toBe(true);
    const first = chunks[0]!.content.split(' ');
    expect(chunks[1]!.content.split(' ')[0]).toBe(first[first.length - chunks[1]!.content.split(' ').indexOf(first.at(-1)!) - 1]);
  });
  it('remembers pages and sheets', () => {
    expect(chunkText('[Page 1]\nHello\n\n[Page 2]\nWorld', options)).toEqual([{ location: 'Page 1', content: 'Hello' }, { location: 'Page 2', content: 'World' }]);
  });
  it('repeats the header row of a table and never cuts a row', () => {
    const rows = Array.from({ length: 60 }, (_, i) => `Item ${i},${i * 10}`);
    const chunks = chunkText(`name,price\n${rows.join('\n')}`, { ...options, mimeType: 'text/csv' });
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) expect(c.content.startsWith('name,price\n')).toBe(true);
    expect(chunks.flatMap((c) => c.content.split('\n').slice(1))).toEqual(rows);
  });
  it('cuts endless Tamil text between letters', () => {
    const text = 'கொ'.repeat(500);
    const chunks = chunkText(text, options);
    expect(chunks.map((c) => c.content).join('')).toBe(text);
    expect(chunks.every((c) => c.content.startsWith('கொ'))).toBe(true);
  });
});

it('splits Tamil and Sinhala into whole words', () => {
  expect(wordsOf('அரிசியின் விலை என்ன? The price of ශ්‍රී ලංකා')).toEqual(['அரிசியின்', 'விலை', 'என்ன', 'price', 'ශ්‍රී', 'ලංකා']);
});

describe('tools and embeddings', () => {
  const respond = (body: Response) => { const http = vi.fn<typeof fetch>(async () => body); return { http, p: new OpenRouterProvider({ apiKey: 'k', fetch: http }) }; };
  const sse = (...events: object[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n');
  const delta = (d: object) => ({ choices: [{ delta: d }] });

  it('joins calls and reasoning that arrive in fragments, and sends both back whole', async () => {
    const { p } = respond(sse(
      delta({ reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'let ' }] }), delta({ reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'me', signature: 's' }] }),
      delta({ tool_calls: [{ index: 0, id: 'a', function: { name: 'add', arguments: '{"x"' } }, { index: 1, id: 'b', function: { name: 'sub', arguments: '{}' } }] }), delta({ tool_calls: [{ index: 0, function: { arguments: ':1}' } }] }),
      delta({ annotations: [{ type: 'url_citation', url_citation: { url: 'https://x.lk', title: 'X', content: 'text' } }] }),
    ));
    const events: StreamEvent[] = [];
    const base: TextRequest = { model: 'm', messages: [], maxOutputTokens: 9, endUser: 'u', allowDataCollection: false };
    for await (const e of p.streamText(base, new AbortController().signal)) events.push(e);
    const calls = events.find((e) => e.type === 'tool_calls')!;
    expect(calls).toEqual({ type: 'tool_calls', calls: [{ id: 'a', name: 'add', arguments: '{"x":1}' }, { id: 'b', name: 'sub', arguments: '{}' }], reasoning: [{ type: 'reasoning.text', index: 0, text: 'let me', signature: 's' }] });
    expect(events).toContainEqual({ type: 'source', source: { url: 'https://x.lk', title: 'X', excerpt: 'text' } });

    const next = respond(sse(delta({ content: 'ok' })));
    for await (const _ of next.p.streamText({
      ...base, temperature: 0.2, toolChoice: 'none', tools: [{ name: 'add', description: 'd', parameters: { type: 'object' } }], webSearch: { maxResults: 5 },
      messages: [{ role: 'assistant', content: [], toolCalls: calls.type === 'tool_calls' ? calls.calls : [], reasoning: [{ type: 'x' }] }, { role: 'tool', toolCallId: 'a', content: [{ type: 'text', text: '2' }] }],
    }, new AbortController().signal)) { /* drain */ }
    const body = JSON.parse(next.http.mock.calls[0]![1]!.body as string);
    expect(body.messages[0]).toMatchObject({ role: 'assistant', content: null, reasoning_details: [{ type: 'x' }], tool_calls: [{ id: 'a', type: 'function', function: { name: 'add', arguments: '{"x":1}' } }, {}] });
    expect(body.messages[1]).toEqual({ role: 'tool', tool_call_id: 'a', content: '2' });
    expect(body).toMatchObject({ temperature: 0.2, tool_choice: 'none' });
    expect(body.tools.map((t: { type: string }) => t.type)).toEqual(['function', 'openrouter:web_search']);
  });

  it('returns vectors in the order asked, and refuses a reply that does not match', async () => {
    const reply = (n: number) => Response.json({ data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }].slice(0, n), usage: { prompt_tokens: 4, cost: 0.001 } });
    expect(await respond(reply(2)).p.embed('m', ['a', 'b'], { allowDataCollection: false })).toEqual({ vectors: [[1], [2]], usage: { inputTokens: 4, outputTokens: 0, costUsd: 0.001 } });
    await expect(respond(reply(1)).p.embed('m', ['a', 'b'], { allowDataCollection: false })).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
  });
});
