import type { CharacterItem, GenerationItem, MediaAssetItem, MediaSetup, StoryboardDetail } from '@omniai/shared';
import { loadEnv, QUEUES, Storage, type MediaJob } from '@omniai/shared/server';
import { resolveProvider, syncMediaModels, syncModels } from '@omniai/ai';
import { withTenant } from '@omniai/database';
import { aiConfig } from '@omniai/shared/server';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { picture } from '../../../tests/fake-media.mjs';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { startFakeOpenRouter } from '../../../tests/fake-openrouter.mjs';
import { checkGeneration, startGeneration, sweepMedia } from '../../worker/src/media.js';
import { startApp } from './helpers.js';

interface Asked { model: string; prompt: string; n?: number; input_references?: { image_url: { url: string } }[]; frame_images?: { frame_type: string }[]; background?: string; generate_audio?: boolean; duration?: number }
const sharp = createRequire(new URL('../../../packages/shared/package.json', import.meta.url))('sharp');
let t: Awaited<ReturnType<typeof startApp>>;
let fake: { state: { images: Asked[]; videos: Asked[]; videoOutage: boolean; files: Map<string, { body: Buffer; type: string }> }; close: () => Promise<void> };
type User = Awaited<ReturnType<typeof t.signUp>>;
let owner: User, member: User, outsider: User, flash: string, gpt: string, veo: string, plain: string;
let queue: Queue<MediaJob>;
const as = (u: User) => ({ cookie: u.cookie, org: u.org });
const quiet = { info() {}, warn() {}, error() {} };
const deps = () => ({ prisma: t.prisma, env: loadEnv(), storage: Storage.from(loadEnv())!, queue, logger: quiet });

/** Does the worker's part for everything waiting, once. */
async function work(last = true) {
  for (const job of await queue.getJobs(['waiting', 'delayed'])) {
    await job.remove();
    if (job.name === 'start') await startGeneration(deps(), job.data); else await checkGeneration(deps(), job.data, { last });
  }
}
const waitingJobs = async () => (await queue.getJobs(['waiting', 'delayed'])).length;
const image = (body: object, who = as(owner), path = 'generate') => t.api('post', `/images/${path}`, { ...who, body: { modelId: flash, prompt: 'A harbour', ...body } });
const video = (body: object, who = as(owner)) => t.api('post', '/videos/generate', { ...who, body: { modelId: veo, prompt: 'Boats leave', duration: 4, resolution: '720p', ...body } });
const job = async (g: { id: string; kind: string }, who = as(owner)) => (await t.api('get', `/${g.kind === 'IMAGE' ? 'images' : 'videos'}/jobs/${g.id}`, who).expect(200)).body as GenerationItem;
const make = async (body: object, who = as(owner)) => { const g = (await image(body, who).expect(201)).body as GenerationItem; await work(); return job(g, who); };
const wallet = async (u = owner) => { const w = await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: u.org } }); return { balance: Number(w.balance) / 1000, reserved: Number(w.reserved) / 1000 }; };
const upload = (bytes: Buffer, name: string, who = as(owner)) => t.api('post', '/media/uploads', who).attach('file', bytes, name);

beforeAll(async () => {
  fake = await startFakeOpenRouter(4556);
  process.env.OPENROUTER_API_KEY = 'sk-test-media';
  t = await startApp();
  await t.prisma.providerCredential.deleteMany();
  queue = new Queue(QUEUES.media, { connection: t.redis });
  const provider = await resolveProvider(t.prisma, aiConfig(loadEnv()));
  await syncModels(t.prisma, provider);
  await syncMediaModels(t.prisma, provider);
  await t.prisma.mediaModel.updateMany({ data: { isEnabled: true } });
  const id = async (externalId: string) => (await t.prisma.mediaModel.findFirstOrThrow({ where: { externalId } })).id;
  [flash, gpt, veo, plain] = await Promise.all(['google/test-flash-lite-image', 'openai/gpt-image-9', 'google/veo-test-lite', 'acme/video-text'].map(id)) as [string, string, string, string];
  owner = await t.signUp('Mowner');
  member = await t.join(owner, 'MEMBER', 'Mmember');
  outsider = await t.signUp('Moutsider');
});
beforeEach(async () => { await t.prisma.creditWallet.updateMany({ data: { balance: 1_000_000n, planBalance: 0 } }); await t.redis.del(...(await t.redis.keys('*rate*').then((k) => (k.length ? k : ['none'])))); });
afterAll(async () => { delete process.env.OPENROUTER_API_KEY; await queue.close(); await t.stop(); await fake.close(); });

describe('images', () => {
  it('lists models without prices, and gives the price before starting', async () => {
    const { body } = await t.api('get', '/media/setup', as(owner)).expect(200);
    const setup = body as MediaSetup;
    expect(setup).toMatchObject({ storageReady: true, creditsPerUsd: 1000 });
    expect(setup.models.find((m) => m.id === flash)).toMatchObject({ kind: 'IMAGE', isDefault: true, options: { maxReferences: 4, transparent: false } });
    expect(JSON.stringify(body)).not.toMatch(/pricing|costUsd|google\/|margin/i);
    const estimate = async (b: object) => (await t.api('post', '/media/estimate', { ...as(owner), body: b }).expect(200)).body.credits;
    expect(await estimate({ kind: 'IMAGE', modelId: flash, count: 2 })).toBeCloseTo(72, 1); // 2 x $0.03 x 1000 x 1.2
    expect(await estimate({ kind: 'VIDEO', modelId: veo, duration: 4, resolution: '720p', audio: false })).toBeCloseTo(144, 1);
  });

  it('holds the price, makes the pictures, charges the real cost once, and serves them by signed link only', async () => {
    const started = (await image({ count: 2, style: 'poster', avoid: 'people', aspectRatio: '16:9' }).expect(201)).body as GenerationItem;
    expect(started).toMatchObject({ status: 'QUEUED', estimate: 72, credits: 0, assets: [] });
    expect(JSON.stringify(started)).not.toContain('finalPrompt');
    expect(await wallet()).toEqual({ balance: 1000, reserved: 72 });
    await work();
    const done = await job(started);
    expect(done).toMatchObject({ status: 'COMPLETE', credits: 48 }); // 2 x $0.02
    expect(done.assets).toHaveLength(2);
    expect(done.assets[0]).toMatchObject({ mimeType: 'image/png', width: 768, height: 432, prompt: 'A harbour' });
    expect(await wallet()).toEqual({ balance: 952, reserved: 0 });
    expect(fake.state.images.at(-1)!.prompt).toBe('A harbour\nStyle: Bold graphic poster, strong shapes, few colours.\nDo not show: people.');
    // A repeated job does nothing.
    const asked = fake.state.images.length;
    await startGeneration(deps(), { organizationId: owner.org, generationId: started.id, requestId: 'x' });
    expect(fake.state.images).toHaveLength(asked);

    const { url, thumbnailUrl, downloadUrl } = done.assets[0]!;
    expect((await fetch(url)).headers.get('content-type')).toBe('image/png');
    expect((await fetch(thumbnailUrl!)).headers.get('content-type')).toBe('image/webp');
    expect((await fetch(downloadUrl)).headers.get('content-disposition')).toContain('A%20harbour.png');
    expect((await fetch(url.split('?')[0]!)).status).toBe(403);
    expect((await fetch(url.replace('/0.png', '/1.png'))).status).toBe(403);
    expect(await t.prisma.usageRecord.findFirst({ where: { organizationId: owner.org, module: 'image' } })).toMatchObject({ model: 'google/test-flash-lite-image', status: 'COMPLETE', costExact: true, millicredits: 48_000n });
  });

  it('costs nothing when it fails, says why, and charges only for what arrived', async () => {
    expect(await make({ prompt: '[fail]' })).toMatchObject({ status: 'FAILED', errorCode: 'AI_UNAVAILABLE', credits: 0 });
    expect(await make({ prompt: '[refused]' })).toMatchObject({ status: 'FAILED', errorCode: 'AI_REJECTED', credits: 0 });
    expect(await make({ prompt: '[poor]' })).toMatchObject({ status: 'FAILED', errorCode: 'AI_UNAVAILABLE' }); // only administrators read about the platform's balance
    expect(await make({ prompt: '[svg]' })).toMatchObject({ status: 'FAILED', assets: [] });
    expect(await wallet()).toEqual({ balance: 1000, reserved: 0 });
    // Files saved before something went wrong do not stay behind.
    const before = fake.state.files.size;
    const real = Storage.prototype.put;
    let puts = 0;
    Storage.prototype.put = function (...a) { return ++puts > 1 ? Promise.reject(new Error('disk')) : real.apply(this, a); };
    expect(await make({ prompt: 'storage breaks' })).toMatchObject({ status: 'FAILED', credits: 0 });
    Storage.prototype.put = real;
    expect(fake.state.files.size).toBe(before + 1);
    await sweepMedia(deps());
    expect(fake.state.files.size).toBe(before);
    const half = await make({ prompt: '[half]', count: 2 });
    expect(half).toMatchObject({ status: 'COMPLETE', credits: 24 });
    expect(half.assets).toHaveLength(1);
    expect(await make({ prompt: '[nocost]', count: 2 })).toMatchObject({ credits: 72 });
  });

  it('edits only pictures the person owns', async () => {
    const mine = (await upload(picture(1, 300, 200), 'my shop.png').expect(201)).body as MediaAssetItem;
    expect(mine).toMatchObject({ origin: 'UPLOAD', name: 'my shop.png', width: 300, height: 200 });
    const theirs = (await upload(picture(2, 50, 50), 'x.png', as(outsider)).expect(201)).body as MediaAssetItem;
    const colleague = (await upload(picture(3, 50, 50), 'y.png', { cookie: member.cookie, org: owner.org }).expect(201)).body as MediaAssetItem;
    for (const referenceIds of [[theirs.id], [colleague.id], [mine.id, randomUUID()]]) await image({ referenceIds }, as(owner), 'edit').expect(404);
    await image({}, as(owner), 'edit').expect(400);
    const g = (await image({ prompt: '', operation: 'BACKGROUND', referenceIds: [mine.id], count: 3 }, as(owner), 'edit').expect(201)).body;
    await work();
    expect((await job(g)).assets).toHaveLength(1);
    expect(fake.state.images.at(-1)).toMatchObject({ prompt: expect.stringContaining('plain white') });
    expect(fake.state.images.at(-1)!.input_references![0]!.image_url.url).toMatch(/^data:image\/jpeg;base64,/);
    await image({ modelId: gpt, prompt: '', operation: 'BACKGROUND', referenceIds: [mine.id] }, as(owner), 'edit').expect(201);
    await work();
    expect(fake.state.images.at(-1)).toMatchObject({ background: 'transparent' });
  });

  it('refuses what it cannot do: unknown settings, unknown prices, empty wallets, too many at once', async () => {
    await image({ aspectRatio: '7:3' }).expect(400);
    await image({ prompt: ' ' }).expect(400);
    const noPrice = await t.prisma.mediaModel.findFirst({ where: { externalId: 'acme/no-price' } });
    if (noPrice) expect((await image({ modelId: noPrice.id }).expect(409)).body.error.code).toBe('PRICE_UNKNOWN');
    await image({ modelId: veo }).expect(409);
    await t.prisma.creditWallet.updateMany({ where: { organizationId: owner.org }, data: { balance: 10_000n, planBalance: 0 } });
    expect((await image({}).expect(402)).body.error.code).toBe('INSUFFICIENT_CREDITS');
    await t.prisma.creditWallet.updateMany({ data: { balance: 1_000_000n, planBalance: 0 } });
    const codes = (await Promise.all(Array.from({ length: 7 }, () => image({})))).map((r) => r.status).sort();
    expect(codes).toEqual([201, 201, 201, 201, 409, 409, 409]);
    const { items } = (await t.api('get', '/images?limit=1', as(owner)).expect(200)).body as { items: GenerationItem[] };
    await t.api('post', `/media/generations/${items[0]!.id}/cancel`, as(owner)).expect(204);
    await work();
    expect((await job(items[0]!)).status).toBe('CANCELLED');
    await t.api('post', `/media/generations/${items[0]!.id}/cancel`, as(owner)).expect(409);
    expect((await wallet()).reserved).toBe(0);
  });

  it('refuses files that are not pictures, and removes hidden data from the rest', async () => {
    await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'a.png').expect(415);
    await upload(Buffer.from('MZ not a picture'), 'a.jpg').expect(415);
    const photo = await sharp(picture(4, 80, 60)).withExif({ IFD0: { Artist: 'SECRET-PLACE' } }).jpeg().toBuffer();
    expect(photo.includes('SECRET-PLACE')).toBe(true);
    await upload(photo, 'photo.jpg').expect(201);
    expect([...fake.state.files.values()].at(-2)!.body.includes('SECRET-PLACE')).toBe(false);
  });
});

describe('videos', () => {
  it('never shows a result before the provider confirms it, then charges once', async () => {
    const g = (await video({ audio: false }).expect(201)).body as GenerationItem;
    expect(g.estimate).toBe(144);
    await work();
    expect(await job(g)).toMatchObject({ status: 'RUNNING', assets: [], credits: 0 });
    await work(); // in progress
    expect(await job(g)).toMatchObject({ status: 'RUNNING', assets: [] });
    expect((await wallet()).reserved).toBe(144);
    await work();
    const done = await job(g);
    expect(done).toMatchObject({ status: 'COMPLETE', credits: 120, assets: [{ kind: 'VIDEO', mimeType: 'video/mp4' }] });
    expect(await wallet()).toEqual({ balance: 880, reserved: 0 });
    expect(await waitingJobs()).toBe(0);
    await checkGeneration(deps(), { organizationId: owner.org, generationId: g.id, requestId: 'x' }, { last: true });
    expect(await wallet()).toEqual({ balance: 880, reserved: 0 });
    expect(fake.state.videos.at(-1)).toMatchObject({ duration: 4, generate_audio: false });
    expect(await t.prisma.notification.findFirst({ where: { userId: owner.userId, type: 'media.videoReady' } })).toBeTruthy();
    expect((await fetch(done.assets[0]!.url, { headers: { range: 'bytes=0-9' } })).status).toBe(206);
  });

  it('finishes once when two workers see the finished video at the same moment', async () => {
    const g = (await video({}).expect(201)).body as GenerationItem;
    await work(); await work();
    const data = { organizationId: owner.org, generationId: g.id, requestId: 'x' };
    await Promise.all([1, 2, 3].map(() => checkGeneration(deps(), data, { last: true })));
    const done = await job(g);
    expect(done).toMatchObject({ status: 'COMPLETE', credits: 120 });
    expect(done.assets).toHaveLength(1);
    expect(await wallet()).toEqual({ balance: 880, reserved: 0 });
    expect(await t.prisma.usageRecord.count({ where: { organizationId: owner.org, module: 'video', requestId: (await t.prisma.mediaGeneration.findUniqueOrThrow({ where: { id: g.id } })).requestId } })).toBe(1);
    await sweepMedia(deps());
    expect((await fetch(done.assets[0]!.url)).status).toBe(200);
    for (const j of await queue.getJobs(['waiting', 'delayed'])) await j.remove();
  });

  it('costs nothing when it fails or when the result cannot be saved', async () => {
    const run = async (prompt: string, times: number) => { const g = (await video({ prompt }).expect(201)).body as GenerationItem; for (let i = 0; i < times; i++) await work(); return job(g); };
    expect(await run('[fail]', 1)).toMatchObject({ status: 'FAILED', errorCode: 'AI_UNAVAILABLE', credits: 0 });
    expect(await run('[vfail]', 3)).toMatchObject({ status: 'FAILED', errorCode: 'AI_REJECTED', credits: 0 });
    expect(await run('[vlost]', 3)).toMatchObject({ status: 'FAILED', errorCode: 'MEDIA_LOST', credits: 0 });
    expect(await wallet()).toEqual({ balance: 1000, reserved: 0 });
  });

  it('keeps waiting through an outage, and gives up after the deadline', async () => {
    const g = (await video({}).expect(201)).body as GenerationItem;
    await work();
    fake.state.videoOutage = true;
    await work(); await work();
    expect(await job(g)).toMatchObject({ status: 'RUNNING' });
    fake.state.videoOutage = false;
    await work(); await work();
    expect(await job(g)).toMatchObject({ status: 'COMPLETE' });
    const stuck = (await video({ prompt: '[vwait]' }).expect(201)).body as GenerationItem;
    await work(); await work();
    await t.prisma.mediaGeneration.update({ where: { id: stuck.id }, data: { submittedAt: new Date(Date.now() - 4 * 3_600_000) } });
    await work();
    expect(await job(stuck)).toMatchObject({ status: 'FAILED', credits: 0 });
    expect(await waitingJobs()).toBe(0);
  });

  it('uses pictures as first and last frame, and refuses them for models that cannot', async () => {
    const a = (await upload(picture(5, 64, 36), 'a.png').expect(201)).body as MediaAssetItem;
    await video({ modelId: plain, resolution: undefined, firstFrameId: a.id }).expect(409);
    await video({ duration: 5 }).expect(400);
    const g = (await video({ firstFrameId: a.id, lastFrameId: a.id }).expect(201)).body as GenerationItem;
    await work(); await work(); await work();
    expect((await job(g)).status).toBe('COMPLETE');
    expect(fake.state.videos.at(-1)!.frame_images!.map((f) => f.frame_type)).toEqual(['first_frame', 'last_frame']);
  });

  it('recovers after a crash without ordering twice', async () => {
    const old = new Date(Date.now() - 3_600_000);
    const age = (id: string, data = {}) => t.prisma.$executeRaw`UPDATE media_generations SET updated_at = ${old} WHERE id = ${id}::uuid`.then(() => (Object.keys(data).length ? t.prisma.mediaGeneration.update({ where: { id }, data: { ...data, updatedAt: old } }) : undefined));
    // Redis lost the job of one that waits, and of one that runs.
    const waiting = (await video({}).expect(201)).body as GenerationItem;
    const running = (await video({}).expect(201)).body as GenerationItem;
    const jobs = await queue.getJobs(['waiting']);
    for (const j of jobs) { await j.remove(); if (j.data.generationId === running.id) await startGeneration(deps(), j.data); }
    for (const j of await queue.getJobs(['delayed'])) await j.remove();
    await age(waiting.id); await age(running.id);
    expect(await sweepMedia(deps())).toMatchObject({ waiting: 1, running: 1, lost: 0 });
    const asked = fake.state.videos.length;
    await work(); await work(); await work();
    expect([(await job(waiting)).status, (await job(running)).status]).toEqual(['COMPLETE', 'COMPLETE']);
    expect(fake.state.videos).toHaveLength(asked + 1);
    // The worker died while asking.
    const lost = (await video({}).expect(201)).body as GenerationItem;
    for (const j of await queue.getJobs(['waiting'])) await j.remove();
    await age(lost.id, { status: 'SUBMITTING', submittedAt: old });
    expect(await sweepMedia(deps())).toMatchObject({ lost: 1 });
    expect(await job(lost)).toMatchObject({ status: 'FAILED', credits: 0 });
    expect((await wallet()).reserved).toBe(0);
    expect(fake.state.videos).toHaveLength(asked + 1);
  });
});

describe('library', () => {
  it('keeps everything private to one person, also inside a workspace', async () => {
    const g = await make({ prompt: 'Only mine' });
    const asset = g.assets[0]!;
    expect((await t.api('get', `/media/assets/${asset.id}`, as(owner)).expect(200)).body).toMatchObject({ id: asset.id, prompt: 'Only mine' });
    for (const who of [{ cookie: member.cookie, org: owner.org }, as(outsider)]) {
      await t.api('get', `/images/jobs/${g.id}`, who).expect(404);
      await t.api('get', `/media/assets/${asset.id}`, who).expect(404);
      await t.api('patch', `/media/assets/${asset.id}`, { ...who, body: { isFavorite: true } }).expect(404);
      await t.api('delete', `/media/assets/${asset.id}`, who).expect(404);
      await t.api('delete', `/media/generations/${g.id}`, who).expect(404);
      await t.api('post', '/media/characters', { ...who, body: { name: 'x', assetId: asset.id } }).expect(404);
      await image({ operation: 'EDIT', referenceIds: [asset.id] }, who).expect(404);
      const list = (await t.api('get', '/media/assets', who).expect(200)).body as { items: MediaAssetItem[] };
      expect(list.items.some((a) => a.id === asset.id)).toBe(false);
    }
    await t.api('get', '/media/assets', { cookie: outsider.cookie, org: owner.org }).expect(403);
    await t.api('get', '/media/assets').expect(401);
    // The database refuses too, whatever the code says.
    expect(await withTenant(t.prisma, outsider.org, (tx) => tx.mediaAsset.count({ where: { organizationId: owner.org } }))).toBe(0);
    expect(await withTenant(t.prisma, outsider.org, (tx) => tx.mediaGeneration.count({ where: { organizationId: owner.org } }))).toBe(0);
  });

  it('sorts into folders and favourites, finds by prompt, and removes files for good', async () => {
    const asset = (await make({ prompt: 'Blue 100% elephant' })).assets[0]!;
    const folder = (await t.api('post', '/media/folders', { ...as(owner), body: { name: 'Shop' } }).expect(201)).body as { id: string };
    const theirs = (await t.api('post', '/media/folders', { ...as(outsider), body: { name: 'Z' } }).expect(201)).body as { id: string };
    await t.api('patch', `/media/assets/${asset.id}`, { ...as(owner), body: { folderId: theirs.id } }).expect(404);
    await t.api('patch', `/media/assets/${asset.id}`, { ...as(owner), body: { folderId: folder.id, isFavorite: true, name: 'Elephant' } }).expect(204);
    const find = async (q: string) => ((await t.api('get', `/media/assets?${q}`, as(owner)).expect(200)).body.items as MediaAssetItem[]).map((a) => a.id);
    expect(await find('favorite=true')).toEqual([asset.id]);
    expect(await find(`folderId=${folder.id}`)).toEqual([asset.id]);
    expect(await find('q=100%25%20ele')).toEqual([asset.id]);
    expect(await find('q=100%25%25')).toEqual([]);
    expect(await find('kind=VIDEO')).not.toContain(asset.id);
    await t.api('delete', `/media/folders/${folder.id}`, as(owner)).expect(204);
    expect(await find('favorite=true')).toEqual([asset.id]);
    await t.api('delete', `/media/generations/${asset.generationId}`, as(owner)).expect(204);
    expect(await find('favorite=true')).toEqual([asset.id]);
    const key = new URL(asset.url).pathname.replace('/s3/test-media/', '');
    expect(fake.state.files.has(key)).toBe(true);
    await t.api('delete', `/media/assets/${asset.id}`, as(owner)).expect(204);
    expect((await sweepMedia(deps())).removed).toBeGreaterThanOrEqual(2);
    expect(fake.state.files.has(key)).toBe(false);
    expect(await t.prisma.storageTrash.count()).toBe(0);
    // Rows that disappear in bulk leave no files behind either.
    const gone = await t.signUp('Mgone');
    await make({}, as(gone));
    const files = [...fake.state.files.keys()].filter((k) => k.startsWith(gone.org));
    expect(files).toHaveLength(2);
    await t.prisma.mediaAsset.deleteMany({ where: { organizationId: gone.org } });
    await sweepMedia(deps());
    expect([...fake.state.files.keys()].some((k) => k.startsWith(gone.org))).toBe(false);
  });
});

describe('storyboards and prompt help', () => {
  it('improves a prompt and charges for the text', async () => {
    const { body } = await t.api('post', '/media/enhance', { ...as(owner), body: { prompt: 'tea', kind: 'IMAGE' } }).expect(200);
    expect(body.prompt).toContain('milk tea');
    expect((await wallet()).balance).toBeLessThan(1000);
    expect((await wallet()).reserved).toBe(0);
  });

  it('drafts scenes, keeps the video of each scene, and sends the characters along', async () => {
    const bad = await t.api('post', '/media/storyboards', { ...as(owner), body: { idea: '[nojson]', scenes: 3 } });
    expect(bad.status).toBe(503);
    const { id } = (await t.api('post', '/media/storyboards', { ...as(owner), body: { idea: 'Harbour morning', scenes: 3 } }).expect(201)).body;
    const read = async () => (await t.api('get', `/media/storyboards/${id}`, as(owner)).expect(200)).body as StoryboardDetail;
    const board = await read();
    expect(board.scenes).toHaveLength(3);
    const face = (await upload(picture(9, 90, 90), 'nila.png').expect(201)).body as MediaAssetItem;
    const { id: characterId } = (await t.api('post', '/media/characters', { ...as(owner), body: { name: 'Nila', description: 'red scarf', assetId: face.id } }).expect(201)).body;
    expect(((await t.api('get', '/media/characters', as(owner)).expect(200)).body as CharacterItem[])[0]).toMatchObject({ name: 'Nila', asset: { id: face.id } });
    const scenes = board.scenes.map(({ generationId: _, ...s }, i) => ({ ...s, characterIds: i ? [] : [characterId] }));
    await t.api('put', `/media/storyboards/${id}`, { ...as(owner), body: { title: 'Morning', scenes } }).expect(204);
    await t.api('put', `/media/storyboards/${id}`, { ...as(outsider), body: { title: 'Mine now', scenes: [] } }).expect(404);
    const g = (await video({ prompt: scenes[0]!.prompt, scene: { storyboardId: id, sceneId: scenes[0]!.id } }).expect(201)).body as GenerationItem;
    await work();
    expect(fake.state.videos.at(-1)!.prompt).toContain('Nila: red scarf');
    expect(fake.state.videos.at(-1)!.input_references).toHaveLength(1);
    await t.api('put', `/media/storyboards/${id}`, { ...as(owner), body: { title: 'Morning', scenes: [...scenes].reverse() } }).expect(204);
    await work(); await work();
    const after = await read();
    expect(after.scenes[2]).toMatchObject({ id: scenes[0]!.id, generationId: g.id });
    expect(after.generations[0]).toMatchObject({ id: g.id, status: 'COMPLETE' });
    await t.api('delete', `/media/storyboards/${id}`, as(owner)).expect(204);
  });
});

describe('administration', () => {
  it('lets only platform administrators choose the models', async () => {
    await t.api('get', '/admin/ai/media-models', as(owner)).expect(403);
    await t.prisma.user.update({ where: { id: owner.userId }, data: { platformRole: 'ADMIN' } });
    const { body } = await t.api('get', '/admin/ai/media-models', as(owner)).expect(200);
    expect(body.find((m: { id: string }) => m.id === flash)).toMatchObject({ isDefault: true, exampleUsd: 0.03 });
    expect(body.find((m: { id: string }) => m.id === veo).exampleUsd).toBeCloseTo(0.15);
    await t.api('patch', `/admin/ai/media-models/${flash}`, { ...as(owner), body: { isEnabled: false } }).expect(204);
    await image({}).expect(409);
    await t.api('patch', `/admin/ai/media-models/${flash}`, { ...as(owner), body: { isDefault: true } }).expect(204);
    await image({}).expect(201);
  });
});
