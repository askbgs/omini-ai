import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { estimateImageCost, estimateVideoCost, toMillicredits, type ImageCapabilities, type ImagePricing, type VideoCapabilities, type VideoPricing } from '@omniai/ai';
import { CreditsService, type MediaAsset, type MediaGeneration, type MediaKind, type MediaModel, type Prisma, type Tx } from '@omniai/database';
import {
  MEDIA_STYLES, MILLICREDITS, type CharacterItem, type ErrorCode, type GenerationItem, type ImageOperation, type imageSchema, type estimateSchema, type MediaAssetItem, type MediaModelItem, type MediaSetup, type MediaStyle, type Page, type Scene, type videoSchema,
} from '@omniai/shared';
import { cleanUpload, QUEUES, Storage, type Env, type MediaJob } from '@omniai/shared/server';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type { OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV, LOGGER, REDIS } from '../../common/infra.module.js';
import { PlansService } from '../billing/plans.service.js';
import { AiService } from '../ai/ai.service.js';

type ImageInput = z.output<typeof imageSchema>;
type VideoInput = z.output<typeof videoSchema>;
export type AssetRow = MediaAsset & { generation?: Pick<MediaGeneration, 'prompt' | 'modelName'> | null };
const withPrompt = { generation: { select: { prompt: true, modelName: true } } } as const;
const ACTIVE = ['QUEUED', 'SUBMITTING', 'RUNNING'] as const;
const MAX_ACTIVE = { IMAGE: 4, VIDEO: 2 };
const MAX_WORKSPACE_BYTES = 5_000_000_000;

/** What each ready-made edit asks the model for. The person's own words come first. */
const OPERATIONS: Record<Exclude<ImageOperation, 'CREATE' | 'EDIT'>, string> = {
  VARIATION: 'Make a new variation of the reference picture. Keep the subject and the style, and change the composition and details.',
  BACKGROUND: 'Remove the background of the reference picture completely. Keep the main subject exactly as it is, with clean edges.',
  ENLARGE: 'Recreate the reference picture at a higher resolution. Keep the composition, colours, faces and text exactly the same, and only add sharpness and fine detail.',
};

/** Everything here belongs to one person. Colleagues in the workspace do not see it. */
@Injectable()
export class MediaService implements OnApplicationShutdown {
  private readonly queue: Queue<MediaJob>;
  private readonly storage: Storage | null;

  constructor(
    private readonly db: Database, private readonly ai: AiService, private readonly credits: CreditsService, private readonly plans: PlansService,
    @Inject(ENV) env: Env, @Inject(REDIS) redis: Redis, @Inject(LOGGER) private readonly logger: Logger,
  ) {
    this.queue = new Queue(QUEUES.media, { connection: redis, defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: true } });
    this.storage = Storage.from(env);
  }

  async onApplicationShutdown() { await this.queue.close().catch(() => undefined); }

  private files(): Storage {
    if (!this.storage) throw new AppError(503, 'STORAGE_NOT_CONFIGURED');
    return this.storage;
  }

  async setup(): Promise<MediaSetup> {
    const [rows, { creditsPerUsd }] = await Promise.all([this.db.system.mediaModel.findMany({ where: { isEnabled: true, removedAt: null }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] }), this.ai.settings()]);
    return {
      storageReady: !!this.storage, creditsPerUsd,
      models: rows.map((m): MediaModelItem => {
        const base = { id: m.id, name: m.name, isDefault: m.isDefault };
        if (m.kind === 'IMAGE') { const { maxPerRequest: _, ...options } = m.capabilities as unknown as ImageCapabilities; return { ...base, kind: 'IMAGE', options }; }
        const { sizes: _, ...options } = m.capabilities as unknown as VideoCapabilities;
        return { ...base, kind: 'VIDEO', options };
      }),
    };
  }

  // --- Making things ---

  async image(ctx: OrgContext, input: ImageInput): Promise<GenerationItem> {
    const model = await this.model(input.modelId, 'IMAGE');
    const c = model.capabilities as unknown as ImageCapabilities;
    const { operation } = input;
    if (input.referenceIds.length > c.maxReferences) throw new AppError(409, 'MEDIA_NO_REFERENCES');
    const largest = c.resolutions.at(-1);
    const choice = {
      count: operation === 'BACKGROUND' || operation === 'ENLARGE' ? 1 : input.count,
      aspectRatio: operation === 'CREATE' || operation === 'EDIT' ? allowed(input.aspectRatio, c.aspectRatios) : undefined,
      resolution: operation === 'ENLARGE' ? largest : allowed(input.resolution, c.resolutions), quality: allowed(input.quality, c.qualities),
      transparent: c.transparent && (input.transparent || operation === 'BACKGROUND'), referenceIds: input.referenceIds,
    };
    // A model that cannot leave the background empty is asked for plain white, and the person is told so in the interface.
    const instruction = operation === 'CREATE' || operation === 'EDIT' ? '' : OPERATIONS[operation] + (operation === 'BACKGROUND' ? (choice.transparent ? ' Leave the background transparent.' : ' Replace it with plain white.') : '');
    const estimate = estimateImageCost(model.pricing as unknown as ImagePricing, c, { ...choice, references: input.referenceIds.length });
    return this.start(ctx, model, estimate, input.prompt, { ...choice, operation, style: input.style, avoid: input.avoid, finalPrompt: compose(input.prompt, input.style, input.avoid, [instruction]) }, input.referenceIds);
  }

  async video(ctx: OrgContext, input: VideoInput): Promise<GenerationItem> {
    await this.db.tenant(ctx.org.id, (tx) => this.plans.assertVideo(tx, ctx));
    const model = await this.model(input.modelId, 'VIDEO');
    const c = model.capabilities as unknown as VideoCapabilities;
    if (!c.durations.includes(input.duration)) throw new AppError(400, 'VALIDATION_FAILED', [{ field: 'duration', message: 'invalid' }]);
    if ((input.firstFrameId && !c.firstFrame) || (input.lastFrameId && !c.lastFrame)) throw new AppError(409, 'MEDIA_NO_REFERENCES');
    const { scene } = input;
    const characters = scene ? await this.sceneCharacters(ctx, scene) : [];
    // The provider ignores other references when a first frame is given.
    const referenceIds = input.firstFrameId ? [] : [...new Set([...characters.map((x) => x.assetId), ...input.referenceIds])].slice(0, 4);
    const choice = { duration: input.duration, aspectRatio: allowed(input.aspectRatio, c.aspectRatios), resolution: allowed(input.resolution, c.resolutions), audio: c.audio ? input.audio : undefined, firstFrameId: input.firstFrameId, lastFrameId: input.lastFrameId, referenceIds };
    const frames = [input.firstFrameId, input.lastFrameId].filter((x) => x !== null);
    const estimate = estimateVideoCost(model.pricing as unknown as VideoPricing, c, { ...choice, audio: input.audio && c.audio, mode: frames.length ? 'image' : referenceIds.length ? 'reference' : 'text', images: frames.length + referenceIds.length });
    const notes = characters.map((x) => `${x.name}: ${x.description || 'as shown in the reference picture'}`);
    const params = { ...choice, style: input.style, avoid: input.avoid, ...(scene && { scene }), finalPrompt: compose(input.prompt, input.style, input.avoid, notes.length ? [`Characters, always looking the same: ${notes.join('; ')}`] : []) };
    return this.start(ctx, model, estimate, input.prompt, params, [...frames, ...referenceIds], scene ?? undefined);
  }

  /** The most a request can cost, in credits. The same calculation decides how much is held. */
  async estimate(input: z.output<typeof estimateSchema>): Promise<{ credits: number | null }> {
    const [model, settings] = await Promise.all([this.model(input.modelId, input.kind), this.ai.settings()]);
    const usd = input.kind === 'IMAGE'
      ? estimateImageCost(model.pricing as unknown as ImagePricing, model.capabilities as unknown as ImageCapabilities, input)
      : estimateVideoCost(model.pricing as unknown as VideoPricing, model.capabilities as unknown as VideoCapabilities, { ...input, mode: input.frames ? 'image' : input.references ? 'reference' : 'text', images: input.frames + input.references });
    return { credits: usd === null ? null : Number(toMillicredits(usd, settings)) / MILLICREDITS };
  }

  private async start(ctx: OrgContext, model: MediaModel, costUsd: number | null, prompt: string, params: object, assetIds: string[], scene?: { storyboardId: string; sceneId: string }): Promise<GenerationItem> {
    this.files();
    await this.ai.provider(); // no key: says so before anything is stored
    // Never start something whose price is unknown.
    if (costUsd === null) throw new AppError(409, 'PRICE_UNKNOWN');
    const settings = await this.ai.settings();
    const amount = toMillicredits(costUsd, settings) || 1n;
    const orgId = ctx.org.id;
    const row = await this.db.tenant(orgId, async (tx) => {
      // One lock per person, so parallel requests cannot slip past the count.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`media:${ctx.user.id}`}))`;
      if ((await tx.mediaGeneration.count({ where: { userId: ctx.user.id, kind: model.kind, status: { in: [...ACTIVE] } } })) >= MAX_ACTIVE[model.kind]) throw new AppError(409, 'MEDIA_BUSY');
      await this.assertRoom(tx, orgId);
      const ids = [...new Set(assetIds)];
      if (ids.length && (await tx.mediaAsset.count({ where: { id: { in: ids }, userId: ctx.user.id, kind: 'IMAGE' } })) !== ids.length) throw new AppError(404, 'NOT_FOUND');
      const id = randomUUID();
      const hold = await this.credits.reserve(tx, orgId, { amount, module: model.kind === 'IMAGE' ? 'image' : 'video', idempotencyKey: `media:${id}`, ttlMs: 24 * 3_600_000 });
      if (scene) await this.linkScene(tx, ctx, scene, id);
      return tx.mediaGeneration.create({
        data: { id, organizationId: orgId, userId: ctx.user.id, kind: model.kind, modelId: model.id, modelName: model.name, prompt, params: params as Prisma.InputJsonValue, estimate: amount, reservationId: hold.id, requestId: ctx.requestId }, include: { assets: true },
      });
    });
    try {
      await this.queue.add('start', { organizationId: orgId, generationId: row.id, requestId: ctx.requestId }, { jobId: row.id });
    } catch (error) {
      // It stays queued in the database, and the worker's sweep finds it.
      this.logger.error({ requestId: ctx.requestId, err: (error as Error).message }, 'could not queue generation');
    }
    return this.generationItem(row);
  }

  /** Only what has not been handed to the provider can be taken back. */
  async cancel(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const { count } = await tx.mediaGeneration.updateMany({ where: { id, userId: ctx.user.id, status: 'QUEUED' }, data: { status: 'CANCELLED', finishedAt: new Date() } });
      if (!count) throw new AppError(409, 'MEDIA_BUSY');
      const { reservationId } = await tx.mediaGeneration.findUniqueOrThrow({ where: { id } });
      if (reservationId) await this.credits.release(tx, ctx.org.id, reservationId);
    });
  }

  // --- History ---

  async generations(ctx: OrgContext, kind: MediaKind, page: { cursor?: string; limit: number }): Promise<Page<GenerationItem>> {
    const rows = await this.db.tenant(ctx.org.id, (tx) => tx.mediaGeneration.findMany({
      where: { userId: ctx.user.id, kind }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: page.limit + 1, ...(page.cursor && { cursor: { id: page.cursor }, skip: 1 }), include: { assets: { orderBy: { storageKey: 'asc' } } },
    }));
    const items = await Promise.all(rows.slice(0, page.limit).map((g) => this.generationItem(g)));
    return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
  }

  async generation(ctx: OrgContext, id: string, kind?: MediaKind): Promise<GenerationItem> {
    const row = await this.db.tenant(ctx.org.id, (tx) => tx.mediaGeneration.findFirst({ where: { id, userId: ctx.user.id, ...(kind && { kind }) }, include: { assets: { orderBy: { storageKey: 'asc' } } } }));
    if (!row) throw new AppError(404, 'NOT_FOUND');
    return this.generationItem(row);
  }

  /** Takes the entry out of the history. Its pictures stay in the library. */
  async removeGeneration(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const { count } = await tx.mediaGeneration.deleteMany({ where: { id, userId: ctx.user.id, status: { in: ['COMPLETE', 'FAILED', 'CANCELLED'] } } });
      if (!count) throw new AppError(404, 'NOT_FOUND');
    });
  }

  // --- Library ---

  async upload(ctx: OrgContext, name: string, bytes: Buffer): Promise<MediaAssetItem> {
    const storage = this.files();
    await this.db.tenant(ctx.org.id, (tx) => this.assertRoom(tx, ctx.org.id));
    const picture = await cleanUpload(bytes).catch(() => { throw new AppError(415, 'PICTURE_UNSUPPORTED'); });
    const key = `${ctx.org.id}/uploads/${randomUUID()}`;
    await storage.put(`${key}.${picture.extension}`, picture.data, picture.mimeType);
    await storage.put(`${key}-small.webp`, picture.thumbnail, 'image/webp');
    const row = await this.db.tenant(ctx.org.id, (tx) => tx.mediaAsset.create({
      data: { organizationId: ctx.org.id, userId: ctx.user.id, kind: 'IMAGE', origin: 'UPLOAD', name: name.slice(0, 120) || 'picture', storageKey: `${key}.${picture.extension}`, thumbnailKey: `${key}-small.webp`, mimeType: picture.mimeType, size: picture.data.length, width: picture.width, height: picture.height },
    }));
    return this.assetItem(row);
  }

  async assets(ctx: OrgContext, f: { cursor?: string; limit: number; kind?: MediaKind; favorite?: string; uploads?: string; folderId?: string; q?: string }): Promise<Page<MediaAssetItem>> {
    const contains = f.q && { contains: f.q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
    const rows = await this.db.tenant(ctx.org.id, (tx) => tx.mediaAsset.findMany({
      where: {
        userId: ctx.user.id, ...(f.kind && { kind: f.kind }), ...(f.favorite && { isFavorite: true }), origin: f.uploads ? 'UPLOAD' : undefined, ...(f.folderId && { folderId: f.folderId }),
        ...(contains && { OR: [{ name: contains }, { generation: { prompt: contains } }] }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: f.limit + 1, ...(f.cursor && { cursor: { id: f.cursor }, skip: 1 }), include: withPrompt,
    }));
    const items = await Promise.all(rows.slice(0, f.limit).map((a) => this.assetItem(a)));
    return { items, nextCursor: rows.length > f.limit ? items.at(-1)!.id : null };
  }

  async asset(ctx: OrgContext, id: string): Promise<MediaAssetItem> {
    const row = await this.db.tenant(ctx.org.id, (tx) => tx.mediaAsset.findFirst({ where: { id, userId: ctx.user.id }, include: withPrompt }));
    if (!row) throw new AppError(404, 'NOT_FOUND');
    return this.assetItem(row);
  }

  async updateAsset(ctx: OrgContext, id: string, data: { name?: string; isFavorite?: boolean; folderId?: string | null }) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      if (data.folderId && !(await tx.mediaFolder.findFirst({ where: { id: data.folderId, userId: ctx.user.id } }))) throw new AppError(404, 'NOT_FOUND');
      const { count } = await tx.mediaAsset.updateMany({ where: { id, userId: ctx.user.id }, data });
      if (!count) throw new AppError(404, 'NOT_FOUND');
    });
  }

  /** The files follow within minutes: a trigger notes them, and the worker removes them from storage. */
  async removeAsset(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const { count } = await tx.mediaAsset.deleteMany({ where: { id, userId: ctx.user.id } });
      if (!count) throw new AppError(404, 'NOT_FOUND');
    });
  }

  folders(ctx: OrgContext) {
    return this.db.tenant(ctx.org.id, (tx) => tx.mediaFolder.findMany({ where: { userId: ctx.user.id }, orderBy: { name: 'asc' }, select: { id: true, name: true } }));
  }
  createFolder(ctx: OrgContext, name: string) {
    return this.db.tenant(ctx.org.id, async (tx) => {
      if ((await tx.mediaFolder.count({ where: { userId: ctx.user.id } })) >= 100) throw new AppError(409, 'LIMIT_REACHED');
      return tx.mediaFolder.create({ data: { organizationId: ctx.org.id, userId: ctx.user.id, name }, select: { id: true, name: true } });
    });
  }
  async renameFolder(ctx: OrgContext, id: string, name: string) {
    const { count } = await this.db.tenant(ctx.org.id, (tx) => tx.mediaFolder.updateMany({ where: { id, userId: ctx.user.id }, data: { name } }));
    if (!count) throw new AppError(404, 'NOT_FOUND');
  }
  async removeFolder(ctx: OrgContext, id: string) {
    const { count } = await this.db.tenant(ctx.org.id, (tx) => tx.mediaFolder.deleteMany({ where: { id, userId: ctx.user.id } }));
    if (!count) throw new AppError(404, 'NOT_FOUND');
  }

  // --- Characters ---

  async characters(ctx: OrgContext): Promise<CharacterItem[]> {
    const rows = await this.db.tenant(ctx.org.id, (tx) => tx.mediaCharacter.findMany({ where: { userId: ctx.user.id }, orderBy: { name: 'asc' }, include: { asset: true } }));
    return Promise.all(rows.map(async (c) => ({ id: c.id, name: c.name, description: c.description, asset: await this.assetItem(c.asset) })));
  }
  createCharacter(ctx: OrgContext, input: { name: string; description: string; assetId: string }) {
    return this.db.tenant(ctx.org.id, async (tx) => {
      if ((await tx.mediaCharacter.count({ where: { userId: ctx.user.id } })) >= 100) throw new AppError(409, 'LIMIT_REACHED');
      if (!(await tx.mediaAsset.findFirst({ where: { id: input.assetId, userId: ctx.user.id, kind: 'IMAGE' } }))) throw new AppError(404, 'NOT_FOUND');
      return tx.mediaCharacter.create({ data: { ...input, organizationId: ctx.org.id, userId: ctx.user.id }, select: { id: true } });
    });
  }
  async removeCharacter(ctx: OrgContext, id: string) {
    const { count } = await this.db.tenant(ctx.org.id, (tx) => tx.mediaCharacter.deleteMany({ where: { id, userId: ctx.user.id } }));
    if (!count) throw new AppError(404, 'NOT_FOUND');
  }

  private sceneCharacters(ctx: OrgContext, scene: { storyboardId: string; sceneId: string }) {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const board = await tx.storyboard.findFirst({ where: { id: scene.storyboardId, userId: ctx.user.id } });
      const found = (board?.scenes as unknown as Scene[] | undefined)?.find((s) => s.id === scene.sceneId);
      if (!found) throw new AppError(404, 'NOT_FOUND');
      return tx.mediaCharacter.findMany({ where: { id: { in: found.characterIds }, userId: ctx.user.id } });
    });
  }

  private async linkScene(tx: Tx, ctx: OrgContext, scene: { storyboardId: string; sceneId: string }, generationId: string) {
    const [board] = await tx.$queryRaw<{ scenes: Scene[] }[]>`SELECT scenes FROM storyboards WHERE id = ${scene.storyboardId}::uuid AND user_id = ${ctx.user.id}::uuid FOR UPDATE`;
    if (!board) throw new AppError(404, 'NOT_FOUND');
    const scenes = board.scenes.map((s) => (s.id === scene.sceneId ? { ...s, generationId } : s));
    await tx.storyboard.update({ where: { id: scene.storyboardId }, data: { scenes: scenes as unknown as Prisma.InputJsonValue } });
  }

  // --- Shared pieces ---

  private async model(id: string, kind: MediaKind): Promise<MediaModel> {
    const model = await this.db.system.mediaModel.findFirst({ where: { id, kind, isEnabled: true, removedAt: null } });
    if (!model) throw new AppError(409, 'MODEL_UNAVAILABLE');
    return model;
  }

  private async assertRoom(tx: Tx, organizationId: string) {
    const [used] = await tx.$queryRaw<{ bytes: bigint | null }[]>`SELECT sum(size)::bigint AS bytes FROM media_assets WHERE organization_id = ${organizationId}::uuid`;
    if ((used?.bytes ?? 0n) >= BigInt(MAX_WORKSPACE_BYTES)) throw new AppError(409, 'STORAGE_FULL');
  }

  async generationItem(g: MediaGeneration & { assets: MediaAsset[] }): Promise<GenerationItem> {
    const { finalPrompt: _, ...params } = g.params as Record<string, unknown>;
    return {
      id: g.id, kind: g.kind, modelId: g.modelId, modelName: g.modelName, prompt: g.prompt, params, status: g.status, errorCode: g.errorCode as ErrorCode | null, estimate: Number(g.estimate) / MILLICREDITS, credits: Number(g.millicredits) / MILLICREDITS,
      assets: await Promise.all(g.assets.map((a) => this.assetItem({ ...a, generation: g }))), createdAt: g.createdAt.toISOString(), finishedAt: g.finishedAt?.toISOString() ?? null,
    };
  }

  private async assetItem(a: AssetRow): Promise<MediaAssetItem> {
    const storage = this.files();
    const extension = a.storageKey.split('.').pop()!;
    const file = `${a.name.replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').trim().slice(0, 80) || 'omniai'}`.replace(new RegExp(`\\.${extension}$`, 'i'), '');
    const [url, downloadUrl, thumbnailUrl] = await Promise.all([storage.link(a.storageKey, a.mimeType), storage.link(a.storageKey, a.mimeType, `${file}.${extension}`), a.thumbnailKey ? storage.link(a.thumbnailKey, 'image/webp') : null]);
    return {
      id: a.id, kind: a.kind, origin: a.origin, name: a.name, mimeType: a.mimeType, size: a.size, width: a.width, height: a.height, isFavorite: a.isFavorite, folderId: a.folderId, url, thumbnailUrl, downloadUrl,
      generationId: a.generationId, prompt: a.generation?.prompt ?? null, modelName: a.generation?.modelName ?? null, createdAt: a.createdAt.toISOString(),
    };
  }
}

/** A setting the model does not offer is refused rather than quietly dropped. No list means the model decides by itself. */
function allowed(value: string | undefined, list: string[]): string | undefined {
  if (!value) return undefined;
  if (!list.includes(value)) throw new AppError(400, 'VALIDATION_FAILED');
  return value;
}

function compose(prompt: string, style: MediaStyle | null, avoid: string, extra: string[]): string {
  return [prompt, ...extra, style && `Style: ${MEDIA_STYLES[style]}.`, avoid && `Do not show: ${avoid}.`].filter(Boolean).join('\n');
}
