import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { affordableOutput, AiError, costOfTokens, estimateTokens, toMillicredits, type Usage } from '@omniai/ai';
import { CreditsService } from '@omniai/database';
import { sha256 } from '@omniai/shared/server';
import type { OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database } from '../../common/infra.module.js';
import { AiService } from './ai.service.js';

/** One short text from the platform's default model, charged like any other use. For small helpers inside other modules. */
@Injectable()
export class TextService {
  constructor(private readonly db: Database, private readonly ai: AiService, private readonly credits: CreditsService) {}

  async write(ctx: OrgContext, module: string, system: string, input: string, maxOutput = 1500): Promise<string> {
    const startedAt = performance.now();
    const orgId = ctx.org.id;
    const [provider, settings] = await Promise.all([this.ai.provider(), this.ai.settings()]);
    const model = await this.db.system.aiModel.findFirst({ where: { isEnabled: true, removedAt: null }, orderBy: [{ isDefault: 'desc' }, { outputUsdPerMillion: 'asc' }] });
    if (!model) throw new AppError(503, 'AI_NOT_CONFIGURED');
    const prices = { inputUsdPerMillion: Number(model.inputUsdPerMillion), outputUsdPerMillion: Number(model.outputUsdPerMillion) };
    const tokens = estimateTokens(system) + estimateTokens(input) + 20;
    const hold = await this.db.tenant(orgId, async (tx) => {
      const wallet = await tx.creditWallet.findUniqueOrThrow({ where: { organizationId: orgId } });
      if (affordableOutput(prices, settings, tokens, maxOutput, wallet.balance - wallet.reserved) < maxOutput) throw new AppError(402, 'INSUFFICIENT_CREDITS');
      return this.credits.reserve(tx, orgId, { amount: toMillicredits(costOfTokens(prices, tokens, maxOutput), settings) || 1n, module, idempotencyKey: `${module}:${randomUUID()}` });
    });
    let text = '', usage: Usage | null = null, failure: unknown;
    try {
      const stream = provider.streamText({
        model: model.externalId, maxOutputTokens: maxOutput, endUser: sha256(`omniai:${ctx.user.id}`).slice(0, 32), allowDataCollection: settings.allowDataCollection,
        messages: [{ role: 'system', content: [{ type: 'text', text: system }] }, { role: 'user', content: [{ type: 'text', text: input }] }],
      }, AbortSignal.timeout(90_000));
      for await (const e of stream) { if (e.type === 'text') text += e.text; else if (e.type === 'usage') usage = e.usage; }
      if (!text.trim()) throw new AiError('AI_UNAVAILABLE', 'the model returned an empty reply');
    } catch (error) { failure = error instanceof AiError ? error : new AiError('AI_UNAVAILABLE', (error as Error).message); }
    const u = usage as Usage | null;
    const outputTokens = u?.outputTokens ?? estimateTokens(text);
    const costUsd = failure ? 0 : (u?.costUsd ?? costOfTokens(prices, u?.inputTokens ?? tokens, outputTokens));
    const charge = toMillicredits(costUsd, settings);
    await this.db.tenant(orgId, async (tx) => {
      if (charge > 0n) await this.credits.settle(tx, orgId, hold.id, charge); else await this.credits.release(tx, orgId, hold.id);
      await tx.usageRecord.create({
        data: {
          organizationId: orgId, userId: ctx.user.id, module, provider: 'OPENROUTER', model: model.externalId, status: failure ? 'FAILED' : 'COMPLETE', errorCode: failure ? (failure as AiError).code : null, inputTokens: failure ? 0 : (u?.inputTokens ?? tokens), outputTokens,
          costUsd: costUsd.toFixed(9), costExact: u?.costUsd != null || costUsd === 0, millicredits: charge, durationMs: Math.round(performance.now() - startedAt), requestId: ctx.requestId,
        },
      });
    });
    if (failure) {
      const { code } = failure as AiError;
      if (code === 'AI_BALANCE_LOW') await this.ai.warnBalanceLow(model.name);
      throw new AppError(503, this.ai.shownCode(code, ctx.user.platformRole));
    }
    return text.trim();
  }
}
