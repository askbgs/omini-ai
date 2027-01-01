import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AiError, getSpeechModel, MAX_VOICE_SECONDS, readOgg, readSpeech, TinyAsr, TINYASR, toMillicredits, type Heard } from '@omniai/ai';
import { CreditsService } from '@omniai/database';
import { LOCALES, MAX_SPEECH_SECONDS, type Locale } from '@omniai/shared';
import type { OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database } from '../../common/infra.module.js';
import { AiService } from './ai.service.js';

const FORMATS: Record<string, string> = { 'audio/webm': 'webm', 'video/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav' };
/** Only used when OpenRouter reports no cost. On the safe side: most voice models cost about half of it. */
const USD_PER_SECOND = 0.0002;
export interface Recording {
  organizationId: string; userId: string; module: 'assistant' | 'chat' | 'whatsapp'; requestId: string; mimeType: string; data: Buffer;
  /** 'auto' finds out by itself; `fallback` decides when that is not sure. */
  language: string; fallback: Locale;
  role?: OrgContext['user']['platformRole'];
  /** A message that came in by itself: others go first, and it may be somewhat longer. */
  patient?: boolean;
}

/** Speech to text, for everything that listens. Recordings are never stored here. */
@Injectable()
export class SpeechService {
  constructor(private readonly db: Database, private readonly ai: AiService, private readonly credits: CreditsService, private readonly tinyAsr: TinyAsr) {}

  /** What somebody said at the microphone. */
  said(ctx: OrgContext, module: 'assistant' | 'chat', mimeType: string, data: Buffer, language = 'auto') {
    return this.transcribe({ organizationId: ctx.org.id, userId: ctx.user.id, module, requestId: ctx.requestId, mimeType, data, language, fallback: ctx.user.locale, role: ctx.user.platformRole }).then(({ text }) => ({ text }));
  }
  /** Whether the chosen model costs credits. */
  async costs(): Promise<boolean> { return (await getSpeechModel(this.db.system)) !== TINYASR; }

  async transcribe(r: Recording): Promise<{ text: string; millicredits: bigint }> {
    const format = FORMATS[r.mimeType.split(';')[0]!.trim().toLowerCase()];
    if (!format) throw new AppError(415, 'FILE_UNSUPPORTED');
    const startedAt = performance.now(), model = await getSpeechModel(this.db.system);
    if (model === TINYASR) return this.hear(r, startedAt);
    const longest = r.patient ? MAX_VOICE_SECONDS : MAX_SPEECH_SECONDS, [provider, settings] = await Promise.all([this.ai.provider(), this.ai.settings()]);
    const most = toMillicredits(longest * USD_PER_SECOND, settings) || 1n, tenant = r.organizationId;
    const hold = await this.db.tenant(tenant, (tx) => this.credits.reserve(tx, tenant, { amount: most, module: r.module, idempotencyKey: `speech:${randomUUID()}` }));
    let result: Awaited<ReturnType<typeof provider.transcribe>> | null = null, failure: AiError | null = null;
    try { result = await provider.transcribe({ model, data: r.data, format, ...(r.language !== 'auto' && { language: r.language }), allowDataCollection: settings.allowDataCollection }, AbortSignal.timeout(80_000)); } catch (e) { failure = asAiError(e); }
    const costUsd = result ? (result.usage.costUsd ?? (result.seconds ?? longest) * USD_PER_SECOND) : 0, charge = toMillicredits(costUsd, settings);
    await this.db.tenant(tenant, async (tx) => {
      if (charge > 0n) await this.credits.settle(tx, tenant, hold.id, charge); else await this.credits.release(tx, tenant, hold.id);
      await tx.usageRecord.create({ data: { organizationId: tenant, userId: r.userId, module: r.module, provider: 'OPENROUTER', model, status: failure ? 'FAILED' : 'COMPLETE', errorCode: failure?.code ?? null, inputTokens: result?.usage.inputTokens ?? 0, outputTokens: result?.usage.outputTokens ?? 0, costUsd: costUsd.toFixed(9), costExact: !result || result.usage.costUsd !== null, millicredits: charge, durationMs: Math.round(performance.now() - startedAt), requestId: r.requestId } });
    });
    // The chosen model or its hosts may be gone; an administrator can pick another one.
    if (failure) throw new AppError(503, ['MODEL_UNAVAILABLE', 'AI_REJECTED'].includes(failure.code) ? 'SPEECH_UNAVAILABLE' : this.ai.shownCode(failure.code, r.role ?? 'USER'));
    if (!result!.text) throw new AppError(422, 'SPEECH_EMPTY');
    return { text: result!.text.slice(0, 20_000), millicredits: charge };
  }

  /** On our own server: nothing leaves it, and nobody pays. */
  private async hear(r: Recording, startedAt: number) {
    const voice = readOgg(r.data), sound = voice ? { ogg: new Uint8Array(r.data) } : readSpeech(r.data);
    if (!sound) throw new AppError(415, 'FILE_UNSUPPORTED');
    if ((voice ? voice.seconds : (sound as Float32Array).length / 16_000) > (r.patient ? MAX_VOICE_SECONDS : MAX_SPEECH_SECONDS + 5)) throw new AppError(413, 'FILE_TOO_LARGE');
    const own = (LOCALES as readonly string[]).includes(r.language) ? (r.language as Locale) : null;
    let heard: Heard | null = null, failure: AiError | null = null;
    try { heard = await this.tinyAsr.hear({ sound, language: own, fallback: r.fallback, patient: r.patient }); } catch (e) { failure = asAiError(e); }
    await this.db.tenant(r.organizationId, (tx) => tx.usageRecord.create({ data: { organizationId: r.organizationId, userId: r.userId, module: r.module, provider: 'TINYASR', model: TINYASR, status: failure ? 'FAILED' : 'COMPLETE', errorCode: failure?.code ?? null, inputTokens: 0, outputTokens: 0, costUsd: '0', costExact: true, millicredits: 0n, durationMs: Math.round(performance.now() - startedAt), requestId: r.requestId } }));
    if (failure) throw new AppError(503, failure.code === 'AI_BUSY' ? 'AI_BUSY' : 'SPEECH_UNAVAILABLE');
    if (!heard!.text) throw new AppError(422, 'SPEECH_EMPTY');
    return { text: heard!.text.slice(0, 20_000), millicredits: 0n };
  }
}
const asAiError = (e: unknown) => (e instanceof AiError ? e : new AiError('AI_UNAVAILABLE', (e as Error).message));
