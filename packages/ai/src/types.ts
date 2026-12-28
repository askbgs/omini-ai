export type ContentPart = { type: 'text'; text: string } | { type: 'image'; mimeType: string; data: Uint8Array };
export interface ToolCall { id: string; name: string; /** JSON text, exactly as the model wrote it. */ arguments: string }
export interface ToolDefinition { name: string; description: string; parameters: Record<string, unknown> }
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: ContentPart[];
  /** On an assistant message: the tools it asked for. */
  toolCalls?: ToolCall[];
  /** Opaque provider data that some models need back unchanged between tool calls. */
  reasoning?: unknown[];
  /** On a tool message: the call it answers. */
  toolCallId?: string;
}
export interface WebSource { url: string; title: string; excerpt: string }

export interface TextRequest {
  model: string;
  messages: ChatMessage[];
  maxOutputTokens: number;
  /** Opaque id the provider may use to spot abuse. Never an email or name. */
  endUser: string;
  /** False: only route to hosts that do not keep or train on the data. */
  allowDataCollection: boolean;
  temperature?: number;
  tools?: ToolDefinition[];
  /** Tools stay described, so earlier calls make sense, but the model has to answer in words. */
  toolChoice?: 'auto' | 'none';
  /** Lets the model search the web through the provider. */
  webSearch?: { maxResults: number };
}

export interface Usage { inputTokens: number; outputTokens: number; costUsd: number | null }

export type StreamEvent =
  | { type: 'started'; generationId: string }
  | { type: 'thinking' }
  | { type: 'text'; text: string }
  | { type: 'tool_calls'; calls: ToolCall[]; reasoning: unknown[] }
  | { type: 'source'; source: WebSource }
  | { type: 'usage'; usage: Usage }
  | { type: 'finish'; reason: string };

export interface CatalogModel {
  externalId: string;
  name: string;
  contextWindow: number;
  maxOutputTokens: number | null;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  vision: boolean;
  tools: boolean;
  structuredOutput: boolean;
  reasoning: boolean;
  releasedAt: Date | null;
}

export interface SpeechRequest { model: string; data: Uint8Array; format: string; /** Two letters. Left out, the model listens for itself. */ language?: string; allowDataCollection: boolean }
export interface EmbeddingModel { externalId: string; name: string; usdPerMillion: number; maxTokens: number }

// --- Images and video ---
export interface ImageCapabilities {
  aspectRatios: string[]; resolutions: string[]; qualities: string[];
  /** Images per request the provider accepts. More are made with several requests. */
  maxPerRequest: number;
  /** How many reference images it takes. Zero: it cannot edit. */
  maxReferences: number;
  transparent: boolean;
}
export interface VideoCapabilities {
  aspectRatios: string[]; resolutions: string[]; sizes: string[]; durations: number[]; firstFrame: boolean; lastFrame: boolean;
  /** True: sound can be switched on or off. */
  audio: boolean;
}
/** One price line: so many dollars per image, megapixel or token. */
export interface ImagePriceLine { billable: string; unit: string; costUsd: number; variant: string | null }
export type ImagePricing = ImagePriceLine[][]; // one list per host, because any of them may serve the request
export type VideoPricing = Record<string, string>;
export type MediaCatalogModel = { externalId: string; name: string } & (
  | { kind: 'IMAGE'; capabilities: ImageCapabilities; pricing: ImagePricing }
  | { kind: 'VIDEO'; capabilities: VideoCapabilities; pricing: VideoPricing }
);
export interface InlineImage { mimeType: string; data: Uint8Array }
export interface ImageRequest {
  model: string; prompt: string; count: number; aspectRatio?: string; resolution?: string; quality?: string; transparent?: boolean; references: InlineImage[]; allowDataCollection: boolean;
}
export interface VideoRequest {
  model: string; prompt: string; duration?: number; aspectRatio?: string; resolution?: string; audio?: boolean;
  firstFrame?: InlineImage; lastFrame?: InlineImage; references: InlineImage[]; allowDataCollection: boolean;
}
export type VideoJob =
  | { status: 'running' }
  | { status: 'complete'; costUsd: number | null }
  | { status: 'failed'; costUsd: number | null; reason: string };

export type AiErrorCode =
  | 'AI_NOT_CONFIGURED' // no key, or the provider rejected it
  | 'AI_UNAVAILABLE' // outage or timeout
  | 'AI_BALANCE_LOW' // the platform's provider account cannot pay for this request
  | 'AI_BUSY'
  | 'AI_REJECTED' // the provider refused this content or request
  | 'MODEL_UNAVAILABLE';

export class AiError extends Error {
  override readonly name = 'AiError';
  constructor(readonly code: AiErrorCode, message: string, readonly status?: number, readonly retryAfterMs?: number) {
    super(message);
  }
}

/** What the gateway needs from a provider. Methods a provider cannot support are left out, not faked. */
export interface AiProvider {
  /** Throws an AiError if the key does not work. */
  checkKey(): Promise<void>;
  listModels(): Promise<CatalogModel[]>;
  streamText(request: TextRequest, signal: AbortSignal): AsyncGenerator<StreamEvent>;
  /** One vector per text, in the same order. */
  embed(model: string, texts: string[], options: { allowDataCollection: boolean }): Promise<{ vectors: number[][]; usage: Usage }>;
  listEmbeddingModels(): Promise<EmbeddingModel[]>;
  listSpeechModels(): Promise<{ externalId: string; name: string }[]>;
  /** Speech to text. `seconds` is what the provider measured, if it says so. */
  transcribe(request: SpeechRequest, signal: AbortSignal): Promise<{ text: string; seconds: number | null; usage: Usage }>;
  listMediaModels(): Promise<MediaCatalogModel[]>;
  /** Never retried: a lost answer may already have been billed. */
  generateImages(request: ImageRequest): Promise<{ images: Uint8Array[]; costUsd: number | null }>;
  startVideo(request: VideoRequest): Promise<{ jobId: string }>;
  checkVideo(jobId: string): Promise<VideoJob>;
  downloadVideo(jobId: string, maxBytes: number): Promise<Uint8Array>;
  /** Final cost of a finished or cancelled request, or null if the provider does not know it yet. */
  lookupUsage(generationId: string): Promise<Usage | null>;
}
