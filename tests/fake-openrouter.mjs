/**
 * Stands in for OpenRouter in tests. Speaks the same HTTP and SSE, with behaviour picked by words
 * in the last message: [slow] [fail] [poor] [midfail] [silent] [nocost]. Any key works except "bad-key".
 */
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const model = (id, name, input, output, extra = {}) => ({
  id, name, created: extra.created ?? 1_790_000_000, context_length: extra.context ?? 200_000,
  architecture: { input_modalities: extra.vision === false ? ['text'] : ['text', 'image'], output_modalities: ['text'] },
  pricing: { prompt: String(input / 1e6), completion: String(output / 1e6) },
  top_provider: { max_completion_tokens: 32_000 }, supported_parameters: ['tools', 'temperature'], expiration_date: null,
});
export const MODELS = [
  model('openai/test-large', 'OpenAI: Test Large', 2, 10),
  model('google/test-flash', 'Google: Test Flash', 0.1, 0.4),
  model('deepseek/test-text', 'DeepSeek: Test Text', 0.3, 1, { vision: false }),
  model('qwen/test-tiny', 'Qwen: Test Tiny', 1, 2, { context: 1000, vision: false }),
  model('acme/unlisted', 'Acme: Unlisted', 5, 25),
];

/** The one inbox Resend's shared test address may write to. */
export const RESEND_OWNER = /^boss\./;

export function startFakeOpenRouter(port = 4555) {
  const state = { requests: [], generations: new Map(), aborted: 0, models: MODELS, emails: [] };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (status, body, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
    if (url.pathname === '/resend/emails') { // also stands in for Resend, with its real error texts
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const mail = JSON.parse(raw);
      if (req.headers.authorization === 'Bearer re_wrong_key') return json(400, { statusCode: 400, name: 'validation_error', message: 'API key is invalid' });
      if (mail.from.includes('@resend.dev') && !RESEND_OWNER.test(mail.to[0])) return json(403, { statusCode: 403, name: 'validation_error', message: 'You can only send testing emails to your own email address (x@y.lk).' });
      if (mail.from.includes('@unverified.lk')) return json(403, { statusCode: 403, name: 'validation_error', message: 'The unverified.lk domain is not verified. Please, add and verify your domain.' });
      state.emails.push(mail);
      return json(200, { id: `email-${state.emails.length}` });
    }
    if (url.pathname.endsWith('/models')) return json(200, { data: state.models });
    if (req.headers.authorization === 'Bearer bad-key') return json(401, { error: { code: 401, message: 'No auth credentials found' } });
    if (url.pathname.endsWith('/key')) return json(200, { data: { label: 'test', limit: null } });
    if (url.pathname.endsWith('/generation')) {
      const data = state.generations.get(url.searchParams.get('id'));
      return data ? json(200, { data }) : json(404, { error: { code: 404, message: 'Resource not found' } });
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    state.requests.push(body);
    const last = body.messages.at(-1).content;
    const prompt = typeof last === 'string' ? last : last.map((p) => p.text ?? '').join(' ');
    if (prompt.includes('[fail]')) return json(502, { error: { code: 502, message: 'Provider returned error' } });

    if (prompt.includes('[poor]')) return json(402, { error: { code: 402, message: 'This request requires more credits, or fewer max_tokens.' } });

    const id = `gen-${state.requests.length}`;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-generation-id': id });
    const send = (data) => res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model: body.model, ...data })}\n\n`);
    const say = (content) => send({ choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] });
    let closed = false;
    res.on('close', () => { if (!res.writableFinished) { closed = true; state.aborted++; state.generations.set(id, { id, total_cost: 0.002, native_tokens_prompt: 50, native_tokens_completion: 20, cancelled: true }); } });
    res.write(': OPENROUTER PROCESSING\n\n');
    if (prompt.includes('[midfail]')) {
      say('Half a ');
      send({ error: { code: 502, message: 'Provider disconnected' }, choices: [{ index: 0, delta: { content: '' }, finish_reason: 'error' }] });
      return res.end();
    }
    if (prompt.includes('[slow]')) {
      for (let i = 1; i <= 300 && !closed; i++) { say(`word${i} `); await new Promise((r) => setTimeout(r, 100)); }
      if (closed) return;
    } else if (!prompt.includes('[silent]')) {
      const reply = process.env.FAKE_REPLY ?? `You said: **${prompt.slice(-200)}**\n\n\`\`\`js\nconst total = 1500;\n\`\`\`\n`;
      for (const part of reply.match(/[\s\S]{1,12}/gu)) { say(part); await new Promise((r) => setTimeout(r, Number(process.env.FAKE_DELAY ?? 1))); }
    }
    const usage = { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140, ...(prompt.includes('[nocost]') ? {} : { cost: 0.001 }) };
    send({ choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: 'stop' }] });
    send({ choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: 'stop' }], usage });
    res.end('data: [DONE]\n\n');
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ state, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await startFakeOpenRouter(Number(process.env.PORT ?? 4555));
  console.log('fake OpenRouter ready');
}
