import { z } from 'zod';
import { readSse } from './sse.js';
import { AiError, type AiProvider, type CatalogModel, type ChatMessage, type EmbeddingModel, type ImageRequest, type InlineImage, type MediaCatalogModel, type SpeechRequest, type StreamEvent, type TextRequest, type ToolCall, type Usage, type VideoJob, type VideoRequest } from './types.js';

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
    delta: z.object({
      content: z.string().nullish(), reasoning: z.string().nullish(),
      reasoning_details: z.array(z.looseObject({ type: z.string().optional(), index: z.number().nullish() })).nullish(),
      tool_calls: z.array(z.object({ index: z.number().default(0), id: z.string().nullish(), function: z.object({ name: z.string().nullish(), arguments: z.string().nullish() }).nullish() })).nullish(),
      annotations: z.array(z.looseObject({ type: z.string(), url_citation: z.object({ url: z.string(), title: z.string().nullish(), content: z.string().nullish() }).nullish() })).nullish(),
    }).nullish(),
    finish_reason: z.string().nullish(),
  })).nullish(),
  usage: usageSchema.nullish(),
});
const embeddingSchema = z.object({
  data: z.array(z.object({ index: z.number(), embedding: z.array(z.number()).min(1) })),
  usage: z.object({ prompt_tokens: z.number().catch(0), cost: z.number().nullish() }).nullish(),
});
const speechSchema = z.object({ text: z.string(), usage: z.object({ cost: z.number().nullish(), seconds: z.number().nullish(), input_tokens: z.number().nullish(), output_tokens: z.number().nullish() }).nullish() });
const paramSchema = z.record(z.string(), z.looseObject({ values: z.array(z.union([z.string(), z.number()])).nullish(), min: z.number().nullish(), max: z.number().nullish() }).nullish());
const imageModelSchema = z.object({ id: z.string(), name: z.string(), supported_parameters: paramSchema.nullish(), architecture: z.object({ input_modalities: z.array(z.string()).nullish(), output_modalities: z.array(z.string()).nullish() }).nullish() });
const imageEndpointsSchema = z.object({ endpoints: z.array(z.object({ supported_parameters: paramSchema.nullish(), pricing: z.array(z.object({ billable: z.string(), unit: z.string(), cost_usd: z.coerce.number(), variant: z.string().nullish() })).nullish() })) });
const videoModelSchema = z.object({
  id: z.string(), name: z.string(), supported_durations: z.array(z.number()).nullish(), supported_resolutions: z.array(z.string()).nullish(), supported_aspect_ratios: z.array(z.string()).nullish(),
  supported_sizes: z.array(z.string()).nullish(), supported_frame_images: z.array(z.string()).nullish(), generate_audio: z.boolean().nullish(), pricing_skus: z.record(z.string(), z.union([z.string(), z.number()])).nullish(), upscale_factor: z.unknown().optional(),
});
const imageReplySchema = z.object({ data: z.array(z.object({ b64_json: z.string() })), usage: z.object({ cost: z.number().nullish() }).nullish() });
const videoJobSchema = z.object({ id: z.string(), status: z.string(), usage: z.object({ cost: z.number().nullish() }).nullish(), error: z.union([z.string(), z.looseObject({ message: z.string().nullish() })]).nullish() });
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

  async listEmbeddingModels(): Promise<EmbeddingModel[]> {
    const body = z.object({ data: z.array(z.unknown()) }).parse(await this.json('/embeddings/models'));
    return body.data.flatMap((raw): EmbeddingModel[] => {
      const m = modelSchema.safeParse({ pricing: { prompt: '0', completion: '0' }, ...(raw as object) });
      const usd = m.success ? Number(m.data.pricing.prompt) : NaN;
      if (!m.success || !(usd >= 0) || !(m.data.architecture?.input_modalities ?? ['text']).includes('text')) return [];
      return [{ externalId: m.data.id, name: m.data.name, usdPerMillion: usd * 1e6, maxTokens: m.data.context_length ?? 0 }];
    });
  }

  async embed(model: string, texts: string[], options: { allowDataCollection: boolean }) {
    const body = JSON.stringify({ model, input: texts, encoding_format: 'float', provider: { data_collection: options.allowDataCollection ? 'allow' : 'deny' } });
    const parsed = embeddingSchema.safeParse(await (await this.request('/embeddings', { method: 'POST', body }, undefined, 60_000)).json());
    if (!parsed.success) throw new AiError('AI_UNAVAILABLE', 'unexpected embedding response');
    const vectors = [...parsed.data.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
    if (vectors.length !== texts.length || vectors.some((v) => v.length !== vectors[0]!.length)) throw new AiError('AI_UNAVAILABLE', 'embedding response does not match the request');
    return { vectors, usage: { inputTokens: parsed.data.usage?.prompt_tokens ?? 0, outputTokens: 0, costUsd: parsed.data.usage?.cost ?? null } };
  }

  async listSpeechModels() {
    const body = z.object({ data: z.array(z.unknown()) }).parse(await this.json('/models?output_modalities=transcription'));
    return body.data.flatMap((raw) => { const m = z.object({ id: z.string(), name: z.string() }).safeParse(raw); return m.success ? [{ externalId: m.data.id, name: m.data.name }] : []; });
  }

  async transcribe(r: SpeechRequest, signal: AbortSignal) {
    const body = JSON.stringify({ model: r.model, input_audio: { data: Buffer.from(r.data).toString('base64'), format: r.format }, ...(r.language && { language: r.language }), provider: { data_collection: r.allowDataCollection ? 'allow' : 'deny' } });
    const parsed = speechSchema.safeParse(await (await this.request('/audio/transcriptions', { method: 'POST', body }, signal, 75_000)).json());
    if (!parsed.success) throw new AiError('AI_UNAVAILABLE', 'unexpected transcription response');
    const { text, usage: u } = parsed.data;
    return { text: text.trim(), seconds: u?.seconds ?? null, usage: { inputTokens: u?.input_tokens ?? 0, outputTokens: u?.output_tokens ?? 0, costUsd: u?.cost ?? null } };
  }

  async listMediaModels(): Promise<MediaCatalogModel[]> {
    const list = z.object({ data: z.array(z.unknown()) });
    const [images, videos] = await Promise.all([this.json('/images/models'), this.json('/videos/models')]);
    const out: MediaCatalogModel[] = [];
    const found = list.parse(images).data.flatMap((raw) => { const m = imageModelSchema.safeParse(raw); return m.success ? [m.data] : []; });
    // Prices are listed per host, one request per model. A few at a time, to stay under rate limits.
    for (let i = 0; i < found.length; i += 5) {
      out.push(...(await Promise.all(found.slice(i, i + 5).map(async (m): Promise<MediaCatalogModel[]> => {
        const parsed = imageEndpointsSchema.safeParse(await this.json(`/images/models/${m.id}/endpoints`).then((r) => (r as { data?: unknown }).data ?? r).catch(() => null));
        if (!parsed.success) return [];
        const p = m.supported_parameters ?? {};
        const values = (key: string) => (p[key]?.values ?? []).map(String);
        const reads = m.architecture?.input_modalities?.includes('image') ?? false;
        return [{
          externalId: m.id, name: m.name, kind: 'IMAGE',
          capabilities: {
            aspectRatios: values('aspect_ratio').filter((v) => /^\d+:\d+$/.test(v)), resolutions: values('resolution'), qualities: values('quality').filter((v) => v !== 'auto'),
            maxPerRequest: Math.min(4, p.n?.max ?? 1), maxReferences: Math.min(8, p.input_references?.max ?? (reads ? 1 : 0)), transparent: values('background').includes('transparent'),
          },
          pricing: parsed.data.endpoints.flatMap((e) => (e.pricing?.length ? [e.pricing.map((l) => ({ billable: l.billable, unit: l.unit, costUsd: l.cost_usd, variant: l.variant ?? null }))] : [])),
        }];
      }))).flat());
    }
    for (const raw of list.parse(videos).data) {
      const m = videoModelSchema.safeParse(raw);
      if (!m.success || m.data.upscale_factor || !m.data.supported_durations?.length || !m.data.pricing_skus) continue; // upscalers and models without a known price
      const v = m.data;
      out.push({
        externalId: v.id, name: v.name, kind: 'VIDEO', pricing: Object.fromEntries(Object.entries(v.pricing_skus!).map(([k, x]) => [k, String(x)])),
        capabilities: {
          durations: [...v.supported_durations!].sort((a, b) => a - b), resolutions: v.supported_resolutions ?? [], aspectRatios: v.supported_aspect_ratios ?? [], sizes: v.supported_sizes ?? [],
          firstFrame: v.supported_frame_images?.includes('first_frame') ?? false, lastFrame: v.supported_frame_images?.includes('last_frame') ?? false, audio: v.generate_audio ?? false,
        },
      });
    }
    return out;
  }

  async generateImages(r: ImageRequest) {
    // Only the settings below are ever sent. In particular nothing that loosens a provider's safety filter.
    const body = JSON.stringify({
      model: r.model, prompt: r.prompt, ...(r.count > 1 && { n: r.count }), ...(r.aspectRatio && { aspect_ratio: r.aspectRatio }), ...(r.resolution && { resolution: r.resolution }), ...(r.quality && { quality: r.quality }),
      ...(r.transparent && { background: 'transparent', output_format: 'png' }), ...(r.references.length && { input_references: r.references.map(imagePart) }),
      provider: { data_collection: r.allowDataCollection ? 'allow' : 'deny' },
    });
    const parsed = imageReplySchema.safeParse(await (await this.request('/images', { method: 'POST', body }, undefined, 300_000)).json());
    if (!parsed.success || !parsed.data.data.length) throw new AiError('AI_UNAVAILABLE', 'the provider returned no image');
    return { images: parsed.data.data.map((d) => new Uint8Array(Buffer.from(d.b64_json, 'base64'))), costUsd: parsed.data.usage?.cost ?? null };
  }

  async startVideo(r: VideoRequest) {
    const frames = [r.firstFrame && { ...imagePart(r.firstFrame), frame_type: 'first_frame' }, r.lastFrame && { ...imagePart(r.lastFrame), frame_type: 'last_frame' }].filter(Boolean);
    const body = JSON.stringify({
      model: r.model, prompt: r.prompt, ...(r.duration && { duration: r.duration }), ...(r.aspectRatio && { aspect_ratio: r.aspectRatio }), ...(r.resolution && { resolution: r.resolution }), ...(r.audio !== undefined && { generate_audio: r.audio }),
      ...(frames.length && { frame_images: frames }), ...(r.references.length && { input_references: r.references.map(imagePart) }),
      provider: { data_collection: r.allowDataCollection ? 'allow' : 'deny' },
    });
    return { jobId: videoJobSchema.parse(await (await this.request('/videos', { method: 'POST', body }, undefined, 120_000)).json()).id };
  }

  async checkVideo(jobId: string): Promise<VideoJob> {
    const job = videoJobSchema.parse(await this.json(`/videos/${encodeURIComponent(jobId)}`));
    const costUsd = job.usage?.cost ?? null;
    if (job.status === 'completed') return { status: 'complete', costUsd };
    if (['failed', 'cancelled', 'expired'].includes(job.status)) return { status: 'failed', costUsd, reason: `${job.status}: ${typeof job.error === 'string' ? job.error : (job.error?.message ?? '')}`.slice(0, 300) };
    return { status: 'running' };
  }

  async downloadVideo(jobId: string, maxBytes: number): Promise<Uint8Array> {
    const response = await this.request(`/videos/${encodeURIComponent(jobId)}/content?index=0`, {}, undefined, 120_000);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += part.length;
      if (size > maxBytes) throw new AiError('AI_UNAVAILABLE', 'the video is too large');
      parts.push(part);
    }
    return Buffer.concat(parts);
  }

  async *streamText(request: TextRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
    const response = await this.open(request, signal);
    const headerId = response.headers.get('x-generation-id');
    let id = headerId;
    if (id) yield { type: 'started', generationId: id };

    const idle = new AbortController();
    let timer = setTimeout(() => idle.abort(), IDLE_MS);
    const events = readSse(response.body!);
    const calls = new Map<number, ToolCall>();
    const reasoning: Record<string, unknown>[] = [];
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
        if (next.done || next.value === '[DONE]') {
          // Calls arrive in fragments, so they are handed over only when complete.
          if (calls.size) yield { type: 'tool_calls', calls: [...calls.values()].filter((c) => c.name).map((c, i) => ({ ...c, id: c.id || `call_${i}` })), reasoning };
          return;
        }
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
        for (const part of choice?.delta?.tool_calls ?? []) {
          const call = calls.get(part.index) ?? { id: '', name: '', arguments: '' };
          calls.set(part.index, { id: call.id || (part.id ?? ''), name: call.name || (part.function?.name ?? ''), arguments: call.arguments + (part.function?.arguments ?? '') });
        }
        for (const part of choice?.delta?.reasoning_details ?? []) mergeReasoning(reasoning, part);
        for (const { url_citation: c } of choice?.delta?.annotations ?? []) if (c) yield { type: 'source', source: { url: c.url, title: c.title || c.url, excerpt: c.content ?? '' } };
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
      ...(request.temperature !== undefined && { temperature: request.temperature }),
      ...((request.tools?.length || request.webSearch) && {
        tools: [
          ...(request.tools ?? []).map((t) => ({ type: 'function', function: t })),
          // A named engine has a published price per search and works the same for every model.
          ...(request.webSearch ? [{ type: 'openrouter:web_search', parameters: { engine: 'exa', max_results: request.webSearch.maxResults, max_total_results: request.webSearch.maxResults } }] : []),
        ],
        ...(request.toolChoice && { tool_choice: request.toolChoice }),
      }),
      messages: request.messages.map(toWire),
    });
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await this.request('/chat/completions', { method: 'POST', body }, signal, FIRST_BYTE_MS);
        if (!response.body) throw new AiError('AI_UNAVAILABLE', 'empty response');
        return response;
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        const retryable = error instanceof AiError && (error.code === 'AI_BUSY' || (error.code === 'AI_UNAVAILABLE' && error.status !== 408));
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
      const call = () => this.http(this.baseUrl + path, {
        ...init,
        headers: {
          authorization: `Bearer ${this.options.apiKey}`, 'content-type': 'application/json',
          ...(this.options.appUrl && { 'http-referer': this.options.appUrl }), 'x-title': 'OmniAI',
        },
        signal: signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal,
      });
      const startedAt = Date.now();
      response = await call().catch((error: Error & { cause?: { code?: string } }) => {
        // A kept connection that the other side closed while it was idle: the question never arrived, so asking again costs nothing twice.
        // Pictures and videos are too expensive for even a small doubt.
        const stale = ['UND_ERR_SOCKET', 'ECONNRESET', 'EPIPE'].includes(error.cause?.code ?? '') && Date.now() - startedAt < 500 && !/^\/(images|videos)/.test(path);
        if (!stale || signal?.aborted) throw error;
        return call();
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

const imagePart = (i: InlineImage) => ({ type: 'image_url', image_url: { url: `data:${i.mimeType};base64,${Buffer.from(i.data).toString('base64')}` } });

function toWire(m: ChatMessage) {
  const text = m.content.map((p) => (p.type === 'text' ? p.text : '')).join('\n\n');
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: text };
  return {
    role: m.role,
    content: m.content.every((p) => p.type === 'text')
      ? (text || (m.toolCalls ? null : ''))
      : m.content.map((p) => p.type === 'text' ? p : { type: 'image_url', image_url: { url: `data:${p.mimeType};base64,${Buffer.from(p.data).toString('base64')}` } }),
    ...(m.toolCalls && { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })) }),
    ...(m.reasoning?.length && { reasoning_details: m.reasoning }),
  };
}

/** Streamed reasoning blocks come in pieces with the same index and type. They must go back whole. */
function mergeReasoning(blocks: Record<string, unknown>[], part: Record<string, unknown>) {
  const last = blocks.at(-1);
  if (!last || last.type !== part.type || last.index !== part.index) return void blocks.push({ ...part });
  for (const [key, value] of Object.entries(part)) {
    if (value == null) continue;
    last[key] = ['text', 'summary', 'data'].includes(key) && typeof last[key] === 'string' ? `${last[key] as string}${value as string}` : value;
  }
}

function toError(status: number, message: string, retryAfterMs?: number): AiError {
  const code =
    status === 401 ? 'AI_NOT_CONFIGURED'
    : status === 402 ? 'AI_BALANCE_LOW' // the platform's own balance, not the customer's
    : status === 404 ? 'MODEL_UNAVAILABLE'
    : status === 429 ? 'AI_BUSY'
    : status >= 400 && status < 500 && status !== 408 ? 'AI_REJECTED'
    : 'AI_UNAVAILABLE';
  return new AiError(code, message.slice(0, 500), status, retryAfterMs);
}
