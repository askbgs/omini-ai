import { AiError, getSettings, resolveProvider, toMillicredits, type AiProvider, type AiSettings, type ImageCapabilities } from '@omniai/ai';
import { CreditsService, withTenant, type MediaGeneration, type Prisma, type PrismaClient } from '@omniai/database';
import type { ErrorCode, GenerationStatus } from '@omniai/shared';
import { aiConfig, checkGenerated, forProvider, Storage, videoType, type Env, type MediaJob } from '@omniai/shared/server';
import type { Queue } from 'bullmq';
import type { Logger } from 'pino';

const MAX_VIDEO_BYTES = 250_000_000;
const CHECK_EVERY_MS = 10_000;
/** A provider that has not finished by now never will. */
const VIDEO_DEADLINE_MS = 3 * 3_600_000;
const MINUTE = 60_000;

export interface MediaParams {
  finalPrompt: string; count?: number; aspectRatio?: string; resolution?: string; quality?: string; transparent?: boolean; referenceIds?: string[];
  duration?: number; audio?: boolean; firstFrameId?: string | null; lastFrameId?: string | null;
}
type Asset = Pick<Prisma.MediaAssetUncheckedCreateInput, 'storageKey' | 'thumbnailKey' | 'mimeType' | 'size' | 'width' | 'height'>;
interface Deps { prisma: PrismaClient; env: Env; storage: Storage; queue: Pick<Queue<MediaJob>, 'add'>; logger: Pick<Logger, 'info' | 'warn' | 'error'> }

const credits = new CreditsService();

/** Queued → asked. The status changes before the provider hears anything, so a repeated job can never order twice. */
export async function startGeneration(d: Deps, job: MediaJob) {
  const { prisma } = d;
  const { count } = await prisma.mediaGeneration.updateMany({ where: { id: job.generationId, status: 'QUEUED' }, data: { status: 'SUBMITTING', submittedAt: new Date() } });
  if (!count) return { skipped: 'already started or cancelled' };
  const g = await prisma.mediaGeneration.findUniqueOrThrow({ where: { id: job.generationId }, include: { model: true } });
  const params = g.params as unknown as MediaParams;
  try {
    if (!g.model) throw new AiError('MODEL_UNAVAILABLE', 'the model is gone');
    const [settings, provider] = await Promise.all([getSettings(prisma), resolveProvider(prisma, aiConfig(d.env))]);
    const picture = async (id: string) => {
      const asset = await prisma.mediaAsset.findFirst({ where: { id, organizationId: g.organizationId, userId: g.userId, kind: 'IMAGE' } });
      if (!asset) throw new AiError('AI_REJECTED', 'a reference picture is gone');
      return forProvider(await d.storage.get(asset.storageKey));
    };
    const references = await Promise.all((params.referenceIds ?? []).map(picture));
    const common = { model: g.model.externalId, prompt: params.finalPrompt, aspectRatio: params.aspectRatio, resolution: params.resolution, references, allowDataCollection: settings.allowDataCollection };
    if (g.kind === 'IMAGE') return await makeImages(d, g, provider, settings, { ...common, quality: params.quality, transparent: params.transparent }, params.count ?? 1);

    const [firstFrame, lastFrame] = await Promise.all([params.firstFrameId, params.lastFrameId].map((id) => (id ? picture(id) : undefined)));
    const { jobId } = await provider.startVideo({ ...common, duration: params.duration, audio: params.audio, firstFrame, lastFrame });
    await prisma.mediaGeneration.update({ where: { id: g.id }, data: { providerJobId: jobId, status: 'RUNNING' } });
    await checkLater(d, job);
    return { providerJobId: jobId };
  } catch (error) {
    return finish(d, g, { status: 'FAILED', errorCode: codeOf(error), reason: (error as Error).message });
  }
}

async function makeImages(d: Deps, g: MediaGeneration & { model: { capabilities: unknown } | null }, provider: AiProvider, settings: AiSettings, request: Omit<Parameters<AiProvider['generateImages']>[0], 'count'>, count: number) {
  const each = Math.max(1, (g.model!.capabilities as ImageCapabilities).maxPerRequest);
  const sizes = Array.from({ length: Math.ceil(count / each) }, (_, i) => Math.min(each, count - i * each));
  const results = await Promise.allSettled(sizes.map((n) => provider.generateImages({ ...request, count: n })));
  const good = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  if (!good.length) throw (results[0] as PromiseRejectedResult).reason;
  const assets: Asset[] = [];
  const saved: string[] = [];
  try {
    for (const [i, bytes] of good.flatMap((r) => r.images).slice(0, count).entries()) {
      const p = await checkGenerated(bytes);
      const key = `${g.organizationId}/${g.id}/${i}`;
      saved.push(`${key}.${p.extension}`, `${key}-small.webp`);
      await d.storage.put(`${key}.${p.extension}`, p.data, p.mimeType);
      await d.storage.put(`${key}-small.webp`, p.thumbnail, 'image/webp');
      assets.push({ storageKey: `${key}.${p.extension}`, thumbnailKey: `${key}-small.webp`, mimeType: p.mimeType, size: p.data.length, width: p.width, height: p.height });
    }
    const exact = good.every((r) => r.costUsd !== null);
    // Without a reported cost, the part of the estimate that belongs to the delivered pictures is charged.
    return await finish(d, g, { status: 'COMPLETE', assets, costUsd: exact ? good.reduce((n, r) => n + r.costUsd!, 0) : null, share: assets.length / count }, settings);
  } catch (error) {
    await discard(d, saved);
    throw error;
  }
}

/** Looks after a running video: waits, saves the result, or records the failure. */
export async function checkGeneration(d: Deps, job: MediaJob, attempt: { last: boolean }) {
  const { prisma } = d;
  const g = await prisma.mediaGeneration.findFirst({ where: { id: job.generationId, status: 'RUNNING' } });
  if (!g?.providerJobId) return { skipped: 'finished' };
  await prisma.mediaGeneration.update({ where: { id: g.id }, data: { updatedAt: new Date() } }); // shows the sweep that somebody is looking
  const settings = await getSettings(prisma);
  let state: Awaited<ReturnType<AiProvider['checkVideo']>>, provider: AiProvider;
  try {
    provider = await resolveProvider(prisma, aiConfig(d.env));
    state = await provider.checkVideo(g.providerJobId);
  } catch (error) {
    // Not knowing is not the same as failing: the video may be fine and paid for.
    d.logger.warn({ generationId: g.id, err: (error as Error).message }, 'could not check video');
    state = { status: 'running' };
  }
  if (state.status === 'running') {
    if (Date.now() - g.submittedAt!.getTime() > VIDEO_DEADLINE_MS) return finish(d, g, { status: 'FAILED', errorCode: 'AI_UNAVAILABLE', reason: 'deadline' });
    await checkLater(d, job);
    return { waiting: true };
  }
  if (state.status === 'failed') {
    const refused = /moderat|safety|policy|blocked|prohibited|rejected|sensitive/i.test(state.reason);
    return finish(d, g, { status: 'FAILED', errorCode: refused ? 'AI_REJECTED' : 'AI_UNAVAILABLE', reason: state.reason, costUsd: state.costUsd });
  }
  let key = '';
  try {
    const bytes = await provider!.downloadVideo(g.providerJobId, MAX_VIDEO_BYTES);
    const type = videoType(bytes);
    if (!type) throw new Error('the provider sent something that is not a video');
    key = `${g.organizationId}/${g.id}/0.${type.extension}`;
    await d.storage.put(key, bytes, type.mimeType);
    return await finish(d, g, { status: 'COMPLETE', costUsd: state.costUsd, assets: [{ storageKey: key, mimeType: type.mimeType, size: bytes.length }] }, settings);
  } catch (error) {
    if (!attempt.last) throw error; // tried again with growing pauses
    if (key) await discard(d, [key]);
    return finish(d, g, { status: 'FAILED', errorCode: 'MEDIA_LOST', reason: (error as Error).message, costUsd: state.costUsd });
  }
}

interface Outcome { status: 'COMPLETE' | 'FAILED'; errorCode?: ErrorCode; reason?: string; assets?: Asset[]; costUsd?: number | null; share?: number }

/** The only place where a request ends and money moves. The row lock makes sure it happens once. */
async function finish(d: Deps, g: MediaGeneration, r: Outcome, settings?: AiSettings) {
  const { organizationId, userId, id } = g;
  const ok = r.status === 'COMPLETE';
  const result = await withTenant(d.prisma, organizationId, async (tx) => {
    const [open] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM media_generations WHERE id = ${id}::uuid AND status IN ('SUBMITTING', 'RUNNING') FOR UPDATE`;
    if (!open) return null;
    const charge = !ok ? 0n : r.costUsd != null ? toMillicredits(r.costUsd, settings!) : BigInt(Math.ceil(Number(g.estimate) * (r.share ?? 1)));
    let charged = 0n;
    if (g.reservationId) {
      const hold = charge > 0n ? await credits.settle(tx, organizationId, g.reservationId, charge) : await credits.release(tx, organizationId, g.reservationId);
      if (hold.status === 'SETTLED') charged = -((await tx.creditTransaction.findFirst({ where: { reservationId: hold.id } }))?.amount ?? 0n);
    }
    // The customer never pays for a failure. The platform may have, so the record keeps the cost.
    const shown = r.errorCode === 'AI_BALANCE_LOW' && (await d.prisma.user.findUnique({ where: { id: userId }, select: { platformRole: true } }))?.platformRole !== 'ADMIN' ? 'AI_UNAVAILABLE' : r.errorCode;
    await tx.mediaGeneration.update({ where: { id }, data: { status: r.status as GenerationStatus, errorCode: shown ?? null, millicredits: charged, finishedAt: new Date() } });
    const name = g.prompt.replace(/\s+/g, ' ').trim().slice(0, 80) || g.modelName;
    for (const a of r.assets ?? []) await tx.mediaAsset.create({ data: { ...a, organizationId, userId, generationId: id, kind: g.kind, origin: 'GENERATED', name } });
    await tx.usageRecord.create({
      data: {
        organizationId, userId, module: g.kind === 'IMAGE' ? 'image' : 'video', provider: 'OPENROUTER', model: (g.modelId && (await tx.mediaModel.findUnique({ where: { id: g.modelId } }))?.externalId) || g.modelName, status: ok ? 'COMPLETE' : 'FAILED', errorCode: r.errorCode ?? null,
        costUsd: (r.costUsd ?? 0).toFixed(9), costExact: r.costUsd != null || !ok, millicredits: charged, durationMs: Date.now() - (g.submittedAt ?? g.createdAt).getTime(), requestId: g.requestId,
      },
    });
    return { status: r.status, charged: Number(charged) };
  });
  if (!result) {
    await discard(d, (r.assets ?? []).flatMap((a) => [a.storageKey, a.thumbnailKey ?? []].flat()));
    return { skipped: 'finished elsewhere' };
  }
  // People leave while a video is made.
  if (g.kind === 'VIDEO') await d.prisma.notification.create({ data: { userId, type: ok ? 'media.videoReady' : 'media.videoFailed', params: { prompt: g.prompt.replace(/\s+/g, ' ').slice(0, 60) } } }).catch((e: Error) => d.logger.error({ err: e.message }, 'could not notify'));
  d.logger[ok ? 'info' : 'warn']({ generationId: id, requestId: g.requestId, code: r.errorCode, reason: r.reason?.slice(0, 300), ...result }, 'generation finished');
  return result;
}

/** Notes files that ended up in no library, so the sweep removes them. */
async function discard(d: Deps, keys: string[]) {
  const used = new Set((await d.prisma.mediaAsset.findMany({ where: { OR: [{ storageKey: { in: keys } }, { thumbnailKey: { in: keys } }] } })).flatMap((a) => [a.storageKey, a.thumbnailKey]));
  await d.prisma.storageTrash.createMany({ data: keys.filter((k) => !used.has(k)).map((key) => ({ key })), skipDuplicates: true });
}

const checkLater = (d: Deps, job: MediaJob) => d.queue.add('check', job, { delay: CHECK_EVERY_MS, attempts: 5, backoff: { type: 'exponential', delay: 5000 }, jobId: `${job.generationId}-check-${Date.now()}` });

const codeOf = (e: unknown): ErrorCode => (e instanceof AiError ? e.code : 'INTERNAL');

/** Every few minutes: picks up work that a crash or a Redis outage left behind, and removes files nobody needs. */
export async function sweepMedia(d: Deps, now = new Date()) {
  const { prisma } = d;
  const before = (ms: number) => ({ lt: new Date(now.getTime() - ms) });
  const pick = (g: MediaGeneration): MediaJob => ({ organizationId: g.organizationId, generationId: g.id, requestId: g.requestId });
  const waiting = await prisma.mediaGeneration.findMany({ where: { status: 'QUEUED', updatedAt: before(5 * MINUTE) }, take: 100 });
  for (const g of waiting) await d.queue.add('start', pick(g), { jobId: `${g.id}-again-${now.getTime()}` });
  const running = await prisma.mediaGeneration.findMany({ where: { status: 'RUNNING', updatedAt: before(5 * MINUTE) }, take: 100 });
  for (const g of running) await checkLater(d, pick(g));
  // Died between asking and hearing back. Asking again could be paid twice, so it is closed for free.
  const lost = await prisma.mediaGeneration.findMany({ where: { status: 'SUBMITTING', updatedAt: before(15 * MINUTE) }, take: 100 });
  for (const g of lost) await finish(d, g, { status: 'FAILED', errorCode: 'AI_UNAVAILABLE', reason: 'worker stopped' });

  const trash = await prisma.storageTrash.findMany({ take: 500, orderBy: { createdAt: 'asc' } });
  let removed = 0;
  for (const { key } of trash) {
    try { await d.storage.remove(key); await prisma.storageTrash.delete({ where: { key } }); removed++; } catch (error) { d.logger.warn({ err: (error as Error).message }, 'could not remove a file'); break; }
  }
  return { waiting: waiting.length, running: running.length, lost: lost.length, removed };
}
