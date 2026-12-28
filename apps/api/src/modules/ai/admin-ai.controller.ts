import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createProvider, credentialContext, encryptSecret, syncModels } from '@omniai/ai';
import { adminModelsSchema, aiSettingsInputSchema, providerKeySchema, updateModelSchema, type AdminAiOverview, type AdminModelItem } from '@omniai/shared';
import { aiConfig, type Env } from '@omniai/shared/server';
import type { z } from 'zod';
import { Ctx, PlatformAdmin, RateLimit, type AuthedContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { Database, ENV } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { AiService } from './ai.service.js';

@ApiTags('admin')
@PlatformAdmin()
@Controller('admin/ai')
export class AdminAiController {
  constructor(
    private readonly db: Database,
    private readonly ai: AiService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private row() {
    return this.db.system.modelProvider.findUniqueOrThrow({ where: { kind: 'OPENROUTER' }, include: { credential: true } });
  }

  @Get()
  async overview(): Promise<AdminAiOverview> {
    const since = new Date(Date.now() - 86_400_000);
    const [row, settings, [health]] = await Promise.all([
      this.row(), this.ai.settings(),
      this.db.system.$queryRaw<{ requests: number; failed: number; median: number | null; cost: number; credits: number }[]>`
        SELECT count(*)::int AS requests, (count(*) FILTER (WHERE status = 'FAILED'))::int AS failed,
          (percentile_cont(0.5) WITHIN GROUP (ORDER BY first_token_ms))::float8 AS median,
          coalesce(sum(cost_usd), 0)::float8 AS cost, (coalesce(sum(millicredits), 0) / 1000)::float8 AS credits
        FROM usage_records WHERE created_at > ${since}`,
    ]);
    return {
      provider: {
        name: row.name, keySource: row.credential ? 'saved' : this.env.OPENROUTER_API_KEY ? 'environment' : null, keyHint: row.credential?.hint ?? null,
        encryptionReady: !!this.env.AI_ENCRYPTION_KEY, lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null, lastError: row.lastError,
      },
      settings,
      health: { requests: health!.requests, failed: health!.failed, medianFirstTokenMs: health!.median && Math.round(health!.median), costUsd: health!.cost, creditsCharged: health!.credits },
    };
  }

  /** Tests the key with the provider before saving it. It is never returned afterwards. */
  @Put('key')
  @HttpCode(204)
  @RateLimit(10, 900)
  @DocBody(providerKeySchema)
  async saveKey(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(providerKeySchema)) { apiKey }: z.output<typeof providerKeySchema>) {
    const master = this.env.AI_ENCRYPTION_KEY;
    if (!master) throw new AppError(503, 'ENCRYPTION_NOT_CONFIGURED');
    const provider = createProvider(aiConfig(this.env), apiKey);
    await provider.checkKey();
    const row = await this.row();
    const data = { ciphertext: encryptSecret(apiKey, master, credentialContext(row.id)), hint: `…${apiKey.slice(-4)}` };
    await this.db.system.$transaction(async (tx) => {
      await tx.providerCredential.upsert({ where: { providerId: row.id }, create: { providerId: row.id, ...data }, update: data });
      await this.audit.record(tx, ctx, 'admin.ai_key_saved', null, { provider: row.name, hint: data.hint });
    });
    if (!row.lastSyncedAt) await syncModels(this.db.system, provider);
  }

  @Delete('key')
  @HttpCode(204)
  async removeKey(@Ctx() ctx: AuthedContext) {
    const row = await this.row();
    await this.db.system.$transaction(async (tx) => {
      await tx.providerCredential.deleteMany({ where: { providerId: row.id } });
      await this.audit.record(tx, ctx, 'admin.ai_key_removed', null, { provider: row.name });
    });
  }

  /** Also serves as the connection test: it checks the key, then reloads models and prices. */
  @Post('sync')
  @HttpCode(200)
  @RateLimit(10, 900)
  async sync() {
    const provider = await this.ai.provider();
    await provider.checkKey();
    return syncModels(this.db.system, provider);
  }

  @Get('models')
  async models(@Query(new ZodPipe(adminModelsSchema)) { q, enabled }: z.output<typeof adminModelsSchema>): Promise<AdminModelItem[]> {
    const rows = await this.db.system.aiModel.findMany({
      where: {
        ...(q && { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { externalId: { contains: q, mode: 'insensitive' as const } }] }),
        ...(enabled ? { isEnabled: enabled === 'true' } : {}),
        // A withdrawn model only matters while someone may still expect it.
        AND: { OR: [{ removedAt: null }, { isEnabled: true }] },
      },
      orderBy: [{ isEnabled: 'desc' }, { name: 'asc' }],
    });
    return rows.map((m) => ({
      id: m.id, externalId: m.externalId, name: m.name, contextWindow: m.contextWindow,
      inputUsdPerMillion: Number(m.inputUsdPerMillion), outputUsdPerMillion: Number(m.outputUsdPerMillion),
      vision: m.vision, tools: m.tools, reasoning: m.reasoning, isEnabled: m.isEnabled, isDefault: m.isDefault, removed: m.removedAt !== null,
    }));
  }

  @Patch('models/:id')
  @HttpCode(204)
  @DocBody(updateModelSchema)
  async updateModel(@Ctx() ctx: AuthedContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateModelSchema)) body: z.output<typeof updateModelSchema>) {
    await this.db.system.$transaction(async (tx) => {
      const model = await tx.aiModel.findUnique({ where: { id } });
      if (!model) throw new AppError(404, 'NOT_FOUND');
      if (body.isDefault) {
        if (model.removedAt) throw new AppError(409, 'MODEL_UNAVAILABLE');
        await tx.aiModel.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
        await tx.aiModel.update({ where: { id }, data: { isDefault: true, isEnabled: true } });
      } else if (body.isEnabled !== undefined) {
        await tx.aiModel.update({ where: { id }, data: { isEnabled: body.isEnabled, ...(!body.isEnabled && { isDefault: false }) } });
      }
      await this.audit.record(tx, ctx, 'admin.ai_model_changed', null, { model: model.externalId, change: JSON.stringify(body) });
    });
  }

  @Put('settings')
  @HttpCode(204)
  @DocBody(aiSettingsInputSchema)
  async saveSettings(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(aiSettingsInputSchema)) value: z.output<typeof aiSettingsInputSchema>) {
    await this.db.system.$transaction(async (tx) => {
      await tx.systemSetting.upsert({ where: { key: 'ai' }, create: { key: 'ai', value }, update: { value } });
      await this.audit.record(tx, ctx, 'admin.ai_settings_changed', null, { settings: JSON.stringify(value) });
    });
  }
}
