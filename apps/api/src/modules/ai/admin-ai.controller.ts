import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createProvider, credentialContext, EMBEDDING_SETTING, encryptSecret, estimateImageCost, estimateVideoCost, getEmbeddingSettings, getSpeechModel, SPEECH_SETTING, syncMediaModels, syncModels, TinyAsr, TINYASR, TINYASR_NAME, type AiProvider, type ImageCapabilities, type ImagePricing, type VideoCapabilities, type VideoPricing } from '@omniai/ai';
import { adminModelsSchema, aiSettingsInputSchema, embeddingModelSchema, providerKeySchema, speechModelSchema, updateModelSchema, type AdminAiOverview, type AdminSpeech, type AdminMediaModelItem, type AdminModelItem, type EmbeddingModelItem } from '@omniai/shared';
import { aiConfig, type Env } from '@omniai/shared/server';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { Ctx, PlatformAdmin, RateLimit, type AuthedContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { Database, ENV, LOGGER } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { AiService } from './ai.service.js';

@ApiTags('admin')
@PlatformAdmin('settings')
@Controller('admin/ai')
export class AdminAiController {
  constructor(
    private readonly db: Database,
    private readonly ai: AiService,
    private readonly audit: AuditService,
    private readonly tinyAsr: TinyAsr,
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  private row() {
    return this.db.system.modelProvider.findUniqueOrThrow({ where: { kind: 'OPENROUTER' }, include: { credential: true } });
  }

  @Get()
  async overview(): Promise<AdminAiOverview> {
    const since = new Date(Date.now() - 86_400_000);
    const [row, settings, embedding, [health], unpaid] = await Promise.all([
      this.row(), this.ai.settings(), getEmbeddingSettings(this.db.system),
      this.db.system.$queryRaw<{ requests: number; failed: number; median: number | null; cost: number; credits: number }[]>`
        SELECT count(*)::int AS requests, (count(*) FILTER (WHERE status = 'FAILED'))::int AS failed,
          (percentile_cont(0.5) WITHIN GROUP (ORDER BY first_token_ms))::float8 AS median,
          coalesce(sum(cost_usd), 0)::float8 AS cost, (coalesce(sum(millicredits), 0) / 1000)::float8 AS credits
        FROM usage_records WHERE created_at > ${since}`,
      // A model that has answered since is fine again, so topping up clears the warning by itself.
      this.db.system.$queryRaw<{ name: string; at: Date }[]>`
        SELECT coalesce(m.name, low.model) AS name, low.at FROM (
          SELECT model, max(created_at) FILTER (WHERE error_code = 'AI_BALANCE_LOW') AS at, max(created_at) FILTER (WHERE status = 'COMPLETE') AS ok
          FROM usage_records WHERE created_at > ${since} GROUP BY model
        ) low LEFT JOIN ai_models m ON m.external_id = low.model
        WHERE low.at IS NOT NULL AND (low.ok IS NULL OR low.ok < low.at) ORDER BY low.at DESC LIMIT 10`,
    ]);
    return {
      provider: {
        name: row.name, keySource: row.credential ? 'saved' : this.env.OPENROUTER_API_KEY ? 'environment' : null, keyHint: row.credential?.hint ?? null,
        encryptionReady: !!this.env.AI_ENCRYPTION_KEY, lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null, lastError: row.lastError,
      },
      settings, embedding,
      balanceLow: unpaid[0] ? { models: unpaid.map((m) => m.name), at: unpaid[0].at.toISOString() } : null,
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
    if (!row.lastSyncedAt) await this.reload(provider);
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
    return this.reload(provider);
  }

  /** Chat must not depend on the picture and video lists, so trouble with those is only logged. */
  private async reload(provider: AiProvider) {
    const result = await syncModels(this.db.system, provider);
    await syncMediaModels(this.db.system, provider).catch((e: Error) => this.logger.error({ err: e.message }, 'could not load media models'));
    return result;
  }

  @Get('media-models')
  async mediaModels(): Promise<AdminMediaModelItem[]> {
    const rows = await this.db.system.mediaModel.findMany({ where: { OR: [{ removedAt: null }, { isEnabled: true }] }, orderBy: [{ kind: 'asc' }, { isEnabled: 'desc' }, { name: 'asc' }] });
    return rows.map((m) => {
      const video = m.capabilities as unknown as VideoCapabilities;
      const seconds = m.kind === 'VIDEO' ? (video.durations.find((d) => d >= 5) ?? video.durations.at(-1)!) : 0;
      const exampleUsd = m.kind === 'IMAGE'
        ? estimateImageCost(m.pricing as unknown as ImagePricing, m.capabilities as unknown as ImageCapabilities, { count: 1, resolution: '1K', references: 0 })
        : (estimateVideoCost(m.pricing as unknown as VideoPricing, video, { duration: seconds, resolution: video.resolutions.includes('720p') ? '720p' : video.resolutions[0], audio: false, mode: 'text', images: 0 }) ?? NaN) * (5 / seconds) || null;
      return { id: m.id, externalId: m.externalId, kind: m.kind, name: m.name, isEnabled: m.isEnabled, isDefault: m.isDefault, removed: m.removedAt !== null, exampleUsd };
    });
  }

  @Patch('media-models/:id')
  @HttpCode(204)
  @DocBody(updateModelSchema)
  async updateMediaModel(@Ctx() ctx: AuthedContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateModelSchema)) body: z.output<typeof updateModelSchema>) {
    await this.db.system.$transaction(async (tx) => {
      const model = await tx.mediaModel.findUnique({ where: { id } });
      if (!model) throw new AppError(404, 'NOT_FOUND');
      if (body.isDefault) {
        if (model.removedAt) throw new AppError(409, 'MODEL_UNAVAILABLE');
        await tx.mediaModel.updateMany({ where: { kind: model.kind, isDefault: true }, data: { isDefault: false } });
        await tx.mediaModel.update({ where: { id }, data: { isDefault: true, isEnabled: true } });
      } else if (body.isEnabled !== undefined) {
        await tx.mediaModel.update({ where: { id }, data: { isEnabled: body.isEnabled, ...(!body.isEnabled && { isDefault: false }) } });
      }
      await this.audit.record(tx, ctx, 'admin.ai_model_changed', null, { model: model.externalId, change: JSON.stringify(body) });
    });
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

  @Get('embedding-models')
  async embeddingModels(): Promise<EmbeddingModelItem[]> {
    return (await (await this.ai.provider()).listEmbeddingModels()).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Used by new knowledge bases. Existing ones keep their model until they are indexed again. */
  @Put('embedding')
  @HttpCode(204)
  @RateLimit(20, 900)
  @DocBody(embeddingModelSchema)
  async saveEmbedding(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(embeddingModelSchema)) { model }: z.output<typeof embeddingModelSchema>) {
    const [provider, settings] = await Promise.all([this.ai.provider(), this.ai.settings()]);
    const found = (await provider.listEmbeddingModels()).find((m) => m.externalId === model);
    if (!found) throw new AppError(409, 'MODEL_UNAVAILABLE');
    await provider.embed(model, ['test'], { allowDataCollection: settings.allowDataCollection }); // fails here, not on the first upload
    const value = { model, usdPerMillion: found.usdPerMillion };
    await this.db.system.$transaction(async (tx) => {
      await tx.systemSetting.upsert({ where: { key: EMBEDDING_SETTING }, create: { key: EMBEDDING_SETTING, value }, update: { value } });
      await this.audit.record(tx, ctx, 'admin.embedding_changed', null, { model });
    });
  }

  @Get('speech')
  async speech(): Promise<AdminSpeech> {
    const model = await getSpeechModel(this.db.system), own = this.tinyAsr.installed ? [{ externalId: TINYASR, name: TINYASR_NAME, own: true as const }] : [];
    // Our own needs no key, so it stays on the list when OpenRouter does not answer.
    const others = await this.ai.provider().then((p) => p.listSpeechModels()).catch((e: unknown) => { if (own.length) return []; throw e; });
    return { model, models: [...own, ...others.sort((a, b) => a.name.localeCompare(b.name))] };
  }

  /** Turns what people say to their assistant into text. */
  @Put('speech')
  @HttpCode(204)
  @DocBody(speechModelSchema)
  async saveSpeech(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(speechModelSchema)) value: z.output<typeof speechModelSchema>) {
    if (value.model === TINYASR ? !this.tinyAsr.installed : !(await (await this.ai.provider()).listSpeechModels()).some((m) => m.externalId === value.model)) throw new AppError(409, 'MODEL_UNAVAILABLE');
    await this.db.system.$transaction(async (tx) => {
      await tx.systemSetting.upsert({ where: { key: SPEECH_SETTING }, create: { key: SPEECH_SETTING, value }, update: { value } });
      await this.audit.record(tx, ctx, 'admin.speech_changed', null, value);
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
