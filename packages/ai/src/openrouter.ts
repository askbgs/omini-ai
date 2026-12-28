import { z } from 'zod';
import { readSse } from './sse.js';
import { AiError, type AiProvider, type CatalogModel, type StreamEvent, type TextRequest, type Usage } from './types.js';

export interface OpenRouterOptions { apiKey: string; baseUrl?: string; appUrl?: string; fetch?: typeof fetch }

const FIRST_BYTE_MS = 90_000;
const IDLE_MS = 120_000;

// Only the fields used here. Anything else OpenRouter adds is ignored.
const modelSchema = z.object({
  id: z.string(),
  name: z.string(),
  created: z.number().nullish(),
  context_length: z.number().nullish(),
  architecture: z.object({ input_modalities: z.array(z.string()).nullish(), output_modalities: z.array(z.string()).nullish() }).nullish(),
  pricing: z.object({ prompt: z.string(), completion: z.string(), request: z.string().nullish() }),
  top_provider: z.object({ max_completion_tokens: z.number().nullish() }).nullish(),
  supported_parameters: z.array(z.string()).nullish(),
});
const usageSchema = z.object({ prompt_tokens: z.number().catch(0), completion_tokens: z.number().catch(0), cost: z.number().nullish() });
const errorSchema = z.object({ code: z.union([z.number(), z.string()]).nullish(), message: z.string().nullish() });
const chunkSchema = z.object({
  id: z.string().nullish(),
  error: errorSchema.nullish(),
  choices: z.array(z.object({
    delta: z.object({ content: z.string().nullish(), reasoning: z.string().nullish() }).nullish(),
    finish_reason: z.string().nullish(),
  })).nullish(),
  usage: usageSchema.nullish(),
});
const generationSchema = z.object({
  data: z.object({
    total_cost: z.number().nullish(),
    native_tokens_prompt: z.number().nullish(), native_tokens_completion: z.number().nullish(),
    tokens_prompt: z.number().nullish(), tokens_completion: z.number().nullish(),
  }),
});

export class OpenRouterProvider implements AiProvider {
  private readonly http: typeof fetch;
  private readonly baseUrl: string;

  constructor(private readonly options: OpenRouterOptions) {
    this.http = options.fetch ?? fetch;
    this.baseUrl = (options.baseUrl ?? 'https://openrouter.ai/api/v1').replace(/\/$/, '');
  }

  async checkKey(): Promise<void> {
    await this.json('/key');
  }

  async listModels(): Promise<CatalogModel[]> {
    const body = z.object({ data: z.array(z.unknown()) }).parse(await this.json('/models'));
    return body.data.flatMap((raw): CatalogModel[] => {
      const parsed = modelSchema.safeParse(raw);
      if (!parsed.success) return []; // one odd entry must not break the whole list
      const m = parsed.data;
      const input = Number(m.pricing.prompt), output = Number(m.pricing.completion);
      const outputs = m.architecture?.output_modalities ?? ['text'];
      // Routers such as openrouter/auto have price -1: the price is unknown and they pick a model by
      // themselves, which breaks both the credit check and the promise not to switch models silently.
      if (!(input >= 0 && output >= 0) || !m.context_length || outputs.some((o) => o !== 'text')) return [];
      const supports = (p: string) => m.supported_parameters?.includes(p) ?? false;
      return [{
        externalId: m.id, name: m.name, contextWindow: Math.floor(m.context_length),
        maxOutputTokens: m.top_provider?.max_completion_tokens ?? null,
        inputUsdPerMillion: input * 1e6, outputUsdPerMillion: output * 1e6,
        vision: m.architecture?.input_modalities?.includes('image') ?? false,
        tools: supports('tools'), structuredOutput: supports('structured_outputs'), reasoning: supports('reasoning'),
        releasedAt: m.created ? new Date(m.created * 1000) : null,
      }];
    });
  }

  async *streamText(request: TextRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
    const response = await this.open(request, signal);
    const headerId = response.headers.get('x-generation-id');
    let id = headerId;
    if (id) yield { type: 'started', generationId: id };

    const idle = new AbortController();
    let timer = setTimeout(() => idle.abort(), IDLE_MS);
    const events = readSse(response.body!);
    const stopped = new Promise<never>((_, reject) => {
      const fail = () => reject(signal.aborted ? signal.reason : new AiError('AI_UNAVAILABLE', 'provider stopped sending data'));
      for (const s of [signal, idle.signal]) s.aborted ? fail() : s.addEventListener('abort', fail, { once: true });
    });
    stopped.catch(() => undefined);
    try {
      while (true) {
        const next = await Promise.race([events.next(), stopped]).catch((e: unknown) => {
          if (signal.aborted || e instanceof AiError) throw e;
          throw new AiError('AI_UNAVAILABLE', `connection lost: ${(e as Error).message}`);
        });
        if (next.done || next.value === '[DONE]') return;
        clearTimeout(timer);
        timer = setTimeout(() => idle.abort(), IDLE_MS);

        let json: unknown;
        try { json = JSON.parse(next.value); } catch { continue; }
        const parsed = chunkSchema.safeParse(json);
        if (!parsed.success) continue;
        const chunk = parsed.data;
        if (!id && chunk.id) yield { type: 'started', generationId: (id = chunk.id) };
        // After a 200, errors arrive inside the stream.
        if (chunk.error) throw toError(Number(chunk.error.code) || 502, chunk.error.message ?? 'stream failed');
        const choice = chunk.choices?.[0];
        if (choice?.delta?.content) yield { type: 'text', text: choice.delta.content };
        else if (choice?.delta?.reasoning) yield { type: 'thinking' };
        if (chunk.usage) yield { type: 'usage', usage: { inputTokens: chunk.usage.prompt_tokens, outputTokens: chunk.usage.completion_tokens, costUsd: chunk.usage.cost ?? null } };
        if (choice?.finish_reason) yield { type: 'finish', reason: choice.finish_reason };
      }
    } finally {
      clearTimeout(timer);
      void events.return(undefined).catch(() => undefined);
    }
  }

  async lookupUsage(generationId: string): Promise<Usage | null> {
    try {
      const { data } = generationSchema.parse(await this.json(`/generation?id=${encodeURIComponent(generationId)}`));
      if (data.total_cost == null) return null;
      return {
        inputTokens: data.native_tokens_prompt ?? data.tokens_prompt ?? 0,
        outputTokens: data.native_tokens_completion ?? data.tokens_completion ?? 0,
        costUsd: data.total_cost,
      };
    } catch {
      return null;
    }
  }

  /** Retries once, and only before any output exists, so a retry can never produce a second reply. */
  private async open(request: TextRequest, signal: AbortSignal): Promise<Response> {
    const body = JSON.stringify({
      model: request.model,
      stream: true,
      max_tokens: request.maxOutputTokens,
      user: request.endUser,
      provider: { data_collection: request.allowDataCollection ? 'allow' : 'deny' },
      messages: request.messages.map((m) => ({
        role: m.role,
        content: m.content.every((p) => p.type === 'text')
          ? m.content.map((p) => (p as { text: string }).text).join('\n\n')
          : m.content.map((p) => p.type === 'text' ? p : { type: 'image_url', image_url: { url: `data:${p.mimeType};base64,${Buffer.from(p.data).toString('base64')}` } }),
      })),
    });
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await this.request('/chat/completions', { method: 'POST', body }, signal, FIRST_BYTE_MS);
        if (!response.body) throw new AiError('AI_UNAVAILABLE', 'empty response');
        return response;
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        const retryable = error instanceof AiError && (error.code === 'AI_BUSY' || (error.code === 'AI_UNAVAILABLE' && error.status !== 402 && error.status !== 408));
        const wait = (error as AiError).retryAfterMs ?? 800;
        if (!retryable || attempt === 2 || wait > 5000) throw error;
        await new Promise((r) => setTimeout(r, wait));
        if (signal.aborted) throw signal.reason;
      }
    }
  }

  private async json(path: string): Promise<unknown> {
    return (await this.request(path, {}, undefined, 20_000)).json();
  }

  private async request(path: string, init: RequestInit, signal: AbortSignal | undefined, timeoutMs: number): Promise<Response> {
    // The timer covers only the wait for headers: a long reply must not be cut off by it.
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), timeoutMs);
    let response: Response;
    try {
      response = await this.http(this.baseUrl + path, {
        ...init,
        headers: {
          authorization: `Bearer ${this.options.apiKey}`, 'content-type': 'application/json',
          ...(this.options.appUrl && { 'http-referer': this.options.appUrl }), 'x-title': 'OmniAI',
        },
        signal: signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal,
      });
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      throw new AiError('AI_UNAVAILABLE', timeout.signal.aborted ? 'provider timed out' : `provider unreachable: ${(error as Error).message}`, timeout.signal.aborted ? 408 : undefined);
    } finally {
      clearTimeout(timer);
    }
    if (response.ok) return response;
    const parsed = z.object({ error: errorSchema }).safeParse(await response.json().catch(() => null));
    const retryAfter = Number(response.headers.get('retry-after'));
    throw toError(response.status, parsed.data?.error.message ?? `HTTP ${response.status}`, retryAfter > 0 ? retryAfter * 1000 : undefined);
  }
}

function toError(status: number, message: string, retryAfterMs?: number): AiError {
  const code =
    status === 401 ? 'AI_NOT_CONFIGURED'
    : status === 402 ? 'AI_UNAVAILABLE' // the platform's own balance, not the customer's
    : status === 404 ? 'MODEL_UNAVAILABLE'
    : status === 429 ? 'AI_BUSY'
    : status >= 400 && status < 500 && status !== 408 ? 'AI_REJECTED'
    : 'AI_UNAVAILABLE';
  return new AiError(code, message.slice(0, 500), status, retryAfterMs);
}
