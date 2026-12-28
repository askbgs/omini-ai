import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { affordableOutput, AiError, costOfTokens, estimateTokens, IMAGE_TOKENS, toMillicredits, type ChatMessage, type Usage } from '@omniai/ai';
import { CreditsService, type AiModel } from '@omniai/database';
import { sha256 } from '@omniai/shared/server';
import type { OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database } from '../../common/infra.module.js';
import { AiService } from './ai.service.js';

export interface TextJob {
  organizationId: string; userId: string; module: string; requestId: string; messages: ChatMessage[]; maxOutput: number;
  /** Without one, the platform's default model writes. */
  model?: AiModel; temperature?: number; endUser?: string;
  /** Costs that belong to the same answer, such as the search before it. */
  extra?: { model: string; inputTokens: number; costUsd: number; costExact: boolean }[];
}

/** One text at a time, without streaming, charged like any other use. For work that no browser waits for, and small helpers inside other modules. */
@Injectable()
export class TextService {
  constructor(private readonly db: Database, private readonly ai: AiService, private readonly credits: CreditsService) {}

  async write(ctx: OrgContext, module: string, system: string, input: string, maxOutput = 1500): Promise<string> {
    const say = (role: 'system' | 'user', text: string): ChatMessage => ({ role, content: [{ type: 'text', text }] });
    try {
      return (await this.complete({ organizationId: ctx.org.id, userId: ctx.user.id, module, requestId: ctx.requestId, messages: [say('system', system), say('user', input)], maxOutput })).text;
    } catch (error) {
      if (error instanceof AiError) throw new AppError(503, this.ai.shownCode(error.code, ctx.user.platformRole));
      throw error;
    }
  }

  /** Throws an AiError when the model fails, which costs nothing, and a 402 when the balance is too small. */
  async complete(job: TextJob): Promise<{ text: string; millicredits: bigint }> {
    const startedAt = performance.now();
    const { organizationId: orgId, module, maxOutput } = job;
    const [provider, settings] = await Promise.all([this.ai.provider(), this.ai.settings()]);
    const model = job.model ?? (await this.db.system.aiModel.findFirst({ where: { isEnabled: true, removedAt: null }, orderBy: [{ isDefault: 'desc' }, { outputUsdPerMillion: 'asc' }] }));
    if (!model) throw new AiError('AI_NOT_CONFIGURED', 'no model is switched on');
    const prices = { inputUsdPerMillion: Number(model.inputUsdPerMillion), outputUsdPerMillion: Number(model.outputUsdPerMillion) };
    const tokens = job.messages.reduce((n, m) => n + m.content.reduce((k, p) => k + (p.type === 'text' ? estimateTokens(p.text) : IMAGE_TOKENS), 8), 20);
    const extraCharge = (job.extra ?? []).reduce((n, x) => n + toMillicredits(x.costUsd, settings), 0n);
    const hold = await this.db.tenant(orgId, async (tx) => {
      const wallet = await tx.creditWallet.findUniqueOrThrow({ where: { organizationId: orgId } });
      if (affordableOutput(prices, settings, tokens, maxOutput, wallet.balance - wallet.reserved - extraCharge) < maxOutput) throw new AppError(402, 'INSUFFICIENT_CREDITS');
      return this.credits.reserve(tx, orgId, { amount: toMillicredits(costOfTokens(prices, tokens, maxOutput), settings) + extraCharge || 1n, module, idempotencyKey: `${module}:${randomUUID()}` });
    });
    let text = '', usage: Usage | null = null, failure: AiError | null = null;
    try {
      const stream = provider.streamText({
        model: model.externalId, maxOutputTokens: maxOutput, temperature: job.temperature, endUser: sha256(`omniai:${job.endUser ?? job.userId}`).slice(0, 32), allowDataCollection: settings.allowDataCollection, messages: job.messages,
      }, AbortSignal.timeout(90_000));
      for await (const e of stream) { if (e.type === 'text') text += e.text; else if (e.type === 'usage') usage = e.usage; }
      if (!text.trim()) throw new AiError('AI_UNAVAILABLE', 'the model returned an empty reply');
    } catch (error) { failure = error instanceof AiError ? error : new AiError('AI_UNAVAILABLE', (error as Error).message); }
    const u = usage as Usage | null;
    const outputTokens = u?.outputTokens ?? estimateTokens(text);
    const costUsd = failure ? 0 : (u?.costUsd ?? costOfTokens(prices, u?.inputTokens ?? tokens, outputTokens));
    const own = toMillicredits(costUsd, settings);
    const charge = failure ? 0n : own + extraCharge;
    const record = { organizationId: orgId, userId: job.userId, module, provider: 'OPENROUTER', durationMs: Math.round(performance.now() - startedAt), requestId: job.requestId };
    await this.db.tenant(orgId, async (tx) => {
      if (charge > 0n) await this.credits.settle(tx, orgId, hold.id, charge); else await this.credits.release(tx, orgId, hold.id);
      await tx.usageRecord.create({
        data: { ...record, model: model.externalId, status: failure ? 'FAILED' : 'COMPLETE', errorCode: failure?.code ?? null, inputTokens: failure ? 0 : (u?.inputTokens ?? tokens), outputTokens, costUsd: costUsd.toFixed(9), costExact: u?.costUsd != null || costUsd === 0, millicredits: own },
      });
      for (const x of job.extra ?? []) await tx.usageRecord.create({ data: { ...record, model: x.model, status: 'COMPLETE', inputTokens: x.inputTokens, costUsd: x.costUsd.toFixed(9), costExact: x.costExact, millicredits: failure ? 0n : toMillicredits(x.costUsd, settings) } });
    });
    if (failure) {
      if (failure.code === 'AI_BALANCE_LOW') await this.ai.warnBalanceLow(model.name);
      throw failure;
    }
    return { text: text.trim(), millicredits: charge };
  }
}
