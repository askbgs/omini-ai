export type ContentPart = { type: 'text'; text: string } | { type: 'image'; mimeType: string; data: Uint8Array };
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: ContentPart[] }

export interface TextRequest {
  model: string;
  messages: ChatMessage[];
  maxOutputTokens: number;
  /** Opaque id the provider may use to spot abuse. Never an email or name. */
  endUser: string;
  /** False: only route to hosts that do not keep or train on the data. */
  allowDataCollection: boolean;
}

export interface Usage { inputTokens: number; outputTokens: number; costUsd: number | null }

export type StreamEvent =
  | { type: 'started'; generationId: string }
  | { type: 'thinking' }
  | { type: 'text'; text: string }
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
  /** Final cost of a finished or cancelled request, or null if the provider does not know it yet. */
  lookupUsage(generationId: string): Promise<Usage | null>;
}
