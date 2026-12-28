import type { DocumentItem, PassageItem } from '@omniai/shared';
import { loadEnv, QUEUES, type KnowledgeJob } from '@omniai/shared/server';
import { withTenant } from '@omniai/database';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { startFakeOpenRouter } from '../../../tests/fake-openrouter.mjs';
import { indexDocument } from '../../worker/src/knowledge.js';
import { runMaintenance } from '../../worker/src/maintenance.js';
import { startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>;
let fake: { state: { embeddings: { model: string; input: string[] }[]; embedFails: number }; close: () => Promise<void> };
type User = Awaited<ReturnType<typeof t.signUp>>;
let owner: User, member: User, outsider: User, base: string;
let queue: Queue<KnowledgeJob>;
const as = (u: User) => ({ cookie: u.cookie, org: u.org });
const inOwnersOrg = (u: User) => ({ cookie: u.cookie, org: owner.org });
const env = () => loadEnv();

/** Does the worker's part for everything waiting. */
async function work(attempt = { number: 0, last: true }) {
  const results = [];
  for (const job of await queue.getJobs(['waiting', 'delayed'])) { await job.remove(); results.push(await indexDocument(t.prisma, env(), job.data, attempt)); }
  return results;
}
const upload = (name: string, text: string | Buffer, who = as(owner), fields: Record<string, string> = {}) => {
  let r = t.api('post', `/knowledge-bases/${base}/documents`, who).attach('file', Buffer.from(text), name);
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r;
};
const docs = async (who = as(owner)) => (await t.api('get', `/knowledge-bases/${base}/documents`, who).expect(200)).body as DocumentItem[];
const search = async (query: string, who = as(owner), more = {}) => (await t.api('post', `/knowledge-bases/${base}/search`, { ...who, body: { query, ...more } }).expect(200)).body as PassageItem[];

beforeAll(async () => {
  fake = await startFakeOpenRouter(4556);
  process.env.OPENROUTER_API_KEY = 'sk-test-knowledge';
  t = await startApp();
  queue = new Queue(QUEUES.knowledge, { connection: t.redis });
  await t.prisma.providerCredential.deleteMany();
  owner = await t.signUp('Kowner');
  member = await t.join(owner, 'MEMBER', 'Kmember');
  outsider = await t.signUp('Koutsider');
  base = (await t.api('post', '/knowledge-bases', { ...as(owner), body: { name: 'Shop' } }).expect(201)).body.id;
});
afterAll(async () => { delete process.env.OPENROUTER_API_KEY; await queue.close(); await t.stop(); await fake.close(); });

describe('indexing and search', () => {
  it('indexes a file, charges for it, and finds passages by words in three languages', async () => {
    const before = await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: owner.org } });
    expect((await upload('returns.txt', 'Returns are accepted within 14 days with a receipt.').expect(201)).body).toMatchObject({ status: 'QUEUED', name: 'returns.txt' });
    await upload('விலை.md', 'அரிசியின் விலை கிலோ 250 ரூபாய்.').expect(201);
    await upload('sinhala.txt', 'සීනි කිලෝග්‍රෑමයක මිල රුපියල් 270 කි.').expect(201);
    await upload('prices.csv', `item,price\n${Array.from({ length: 200 }, (_, i) => `Item number ${i},${i * 5}`).join('\n')}`).expect(201);
    expect(await work()).toHaveLength(4);
    const list = await docs();
    expect(list.every((d) => d.status === 'READY' && d.chunks > 0 && d.credits > 0)).toBe(true);
    expect(list.find((d) => d.name === 'prices.csv')!.chunks).toBeGreaterThan(1);

    expect((await search('returns receipt'))[0]).toMatchObject({ documentName: 'returns.txt', wordMatch: true });
    expect((await search('அரிசி விலை'))[0]!.documentName).toBe('விலை.md'); // "அரிசி" also finds "அரிசியின்"
    expect((await search('සීනි මිල'))[0]!.documentName).toBe('sinhala.txt');
    const row = (await search('Item number 150'))[0]!;
    expect(row.content.startsWith('item,price\n')).toBe(true);
    expect(row.similarity).toBeGreaterThan(0);
    expect(row.similarity).toBeLessThanOrEqual(1);
    expect(await search("'); DROP TABLE users; -- & | ! :* <-> \\")).toBeInstanceOf(Array);
    expect(await search('receipt', as(owner), { source: 'WEBSITE' })).toEqual([]);

    const after = await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: owner.org } });
    expect(after.balance).toBeLessThan(before.balance);
    expect(after.reserved).toBe(0n);
    const sum = await t.prisma.usageRecord.aggregate({ where: { organizationId: owner.org, module: 'knowledge' }, _sum: { millicredits: true } });
    expect(before.balance - after.balance).toBe(sum._sum.millicredits);
  });

  it('reads a public web page, and refuses private addresses', async () => {
    await t.api('post', `/knowledge-bases/${base}/websites`, { ...as(owner), body: { url: 'http://localhost:4556/site/ferry' } }).expect(400); // no dot in the name
    const site = await t.prisma.knowledgeDocument.create({ data: { organizationId: owner.org, knowledgeBaseId: base, createdById: owner.userId, source: 'WEBSITE', name: 'x', url: 'http://localhost:4556/site/ferry', mimeType: 'text/html' } });
    expect(await indexDocument(t.prisma, env(), { organizationId: owner.org, documentId: site.id, revision: 1, requestId: 'r' }, { number: 0, last: true })).toMatchObject({ chunks: 1 });
    expect((await search('ferry leaves', as(owner), { source: 'WEBSITE' }))[0]).toMatchObject({ documentName: 'Harbour News', url: 'http://localhost:4556/site/ferry' });
    for (const url of ['http://169.254.169.254/latest/meta-data', 'http://postgres.railway.internal:5432/', 'http://127.0.0.1:4556/site/ferry', '10.0.0.5']) {
      const { body } = await t.api('post', `/knowledge-bases/${base}/websites`, { ...as(owner), body: { url } }).expect(201);
      await work();
      expect((await docs()).find((d) => d.id === body.id), url).toMatchObject({ status: 'FAILED', errorCode: expect.stringMatching(/PAGE_(BLOCKED|UNREACHABLE)/) });
      await t.api('delete', `/knowledge-bases/${base}/documents/${body.id}`, as(owner)).expect(204);
    }
    await t.api('post', `/knowledge-bases/${base}/websites`, { ...as(owner), body: { url: 'file:///etc/passwd' } }).expect(400);
  });

  it('retries an outage, then gives up for free with a clear reason', async () => {
    const wallet = () => t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: owner.org } });
    const before = await wallet();
    const { body } = await upload('later.txt', 'Opening hours are nine to five.').expect(201);
    fake.state.embedFails = 1;
    await expect(work({ number: 0, last: false })).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect((await docs()).find((d) => d.id === body.id)!.status).toBe('PROCESSING');
    expect(await wallet()).toMatchObject({ balance: before.balance, reserved: 0n });
    const job = { organizationId: owner.org, documentId: body.id, revision: 1, requestId: 'r' };
    fake.state.embedFails = 1;
    expect(await indexDocument(t.prisma, env(), job, { number: 3, last: true })).toMatchObject({ failed: 'AI_UNAVAILABLE' });
    expect((await docs()).find((d) => d.id === body.id)).toMatchObject({ status: 'FAILED', errorCode: 'AI_UNAVAILABLE' });
    await t.api('post', `/knowledge-bases/${base}/documents/${body.id}/reindex`, as(owner)).expect(204);
    expect(await indexDocument(t.prisma, env(), job, { number: 0, last: true })).toMatchObject({ skipped: expect.any(String) }); // the old revision
    await work();
    expect((await search('opening hours'))[0]!.documentName).toBe('later.txt');
  });

  it('sends documents again when their job was lost', async () => {
    const { body } = await upload('lost.txt', 'Forgotten text.').expect(201);
    await queue.drain();
    await t.prisma.$executeRaw`UPDATE knowledge_documents SET updated_at = now() - interval '1 hour' WHERE id = ${body.id}::uuid`;
    await runMaintenance(t.prisma, queue);
    await work();
    expect((await docs()).find((d) => d.id === body.id)!.status).toBe('READY');
  });

  it('refuses files it cannot read, and empty wallets', async () => {
    expect((await upload('photo.txt', Buffer.from('89504e470d0a1a0a', 'hex')).expect(415)).body.error.code).toBe('FILE_UNSUPPORTED');
    expect((await upload('run.exe', 'MZ')).status).toBe(415);
    const poor = await t.signUp('Kpoor');
    const id = (await t.api('post', '/knowledge-bases', { ...as(poor), body: { name: 'P' } })).body.id;
    await t.prisma.creditWallet.update({ where: { organizationId: poor.org }, data: { balance: 0, planBalance: 0 } });
    const doc = (await t.api('post', `/knowledge-bases/${id}/documents`, as(poor)).attach('file', Buffer.from('text here'), 'a.txt')).body;
    await work();
    expect((await t.api('get', `/knowledge-bases/${id}/documents`, as(poor))).body[0]).toMatchObject({ id: doc.id, status: 'FAILED', errorCode: 'INSUFFICIENT_CREDITS' });
    await t.api('post', `/knowledge-bases/${id}/search`, { ...as(poor), body: { query: 'text' } }).expect(402);
  });

  it('moves a base to a new embedding model as a whole', async () => {
    await t.prisma.user.update({ where: { id: owner.userId }, data: { platformRole: 'ADMIN' } });
    await t.api('put', '/admin/ai/embedding', { cookie: owner.cookie, body: { model: 'no/such-model' } }).expect(409);
    await t.api('put', '/admin/ai/embedding', { cookie: owner.cookie, body: { model: 'openai/test-embed' } }).expect(204);
    expect((await t.api('get', `/knowledge-bases/${base}`, as(owner))).body).toMatchObject({ outdated: true, embeddingModel: 'baai/bge-m3' });
    expect((await search('receipt'))[0]!.documentName).toBe('returns.txt'); // still works with its own model
    await t.api('post', `/knowledge-bases/${base}/reindex`, as(owner)).expect(204);
    expect(await search('receipt')).toEqual([]);
    await work();
    expect((await search('receipt'))[0]!.documentName).toBe('returns.txt');
    expect(fake.state.embeddings.at(-1)!.model).toBe('openai/test-embed');
    await t.prisma.systemSetting.deleteMany({ where: { key: 'embedding' } });
  });
});

describe('who sees what', () => {
  it('hides everything from other workspaces', async () => {
    for (const [method, path, body] of [
      ['get', ''], ['get', '/documents'], ['patch', '', { name: 'x' }], ['delete', ''], ['post', '/reindex'], ['post', '/search', { query: 'receipt' }], ['post', '/websites', { url: 'https://example.com' }],
    ] as const) await t.api(method, `/knowledge-bases/${base}${path}`, { ...as(outsider), body }).expect(404);
    expect((await t.api('get', '/knowledge-bases', as(outsider))).body).toEqual([]);
    await t.api('get', '/knowledge-bases', { cookie: outsider.cookie, org: owner.org }).expect((r) => expect([403, 404]).toContain(r.status));
    // And the database agrees, whatever the query asks for.
    expect(await withTenant(t.prisma, outsider.org, (tx) => tx.knowledgeChunk.count())).toBe(0);
    expect(await withTenant(t.prisma, outsider.org, (tx) => tx.knowledgeDocument.count())).toBe(0);
    await expect(withTenant(t.prisma, outsider.org, (tx) => tx.knowledgeDocument.create({ data: { organizationId: outsider.org, knowledgeBaseId: base, source: 'FILE', name: 'x', mimeType: 'text/plain' } }))).rejects.toThrow();
  });

  it('keeps a private document from colleagues, the workspace owner included', async () => {
    const { body } = await upload('diary.txt', 'The secret codeword is pineapple.', inOwnersOrg(member), { visibility: 'PRIVATE' }).expect(201);
    await work();
    expect((await search('codeword pineapple', inOwnersOrg(member)))[0]!.documentName).toBe('diary.txt');
    expect((await search('codeword pineapple')).map((p) => p.documentName)).not.toContain('diary.txt');
    expect((await docs()).map((d) => d.id)).not.toContain(body.id);
    await t.api('delete', `/knowledge-bases/${base}/documents/${body.id}`, as(owner)).expect(404);
  });

  it('lets members add, but not change what others own', async () => {
    const theirs = (await docs()).find((d) => d.name === 'returns.txt')!;
    await t.api('delete', `/knowledge-bases/${base}/documents/${theirs.id}`, inOwnersOrg(member)).expect(403);
    await t.api('delete', `/knowledge-bases/${base}`, inOwnersOrg(member)).expect(403);
    await t.api('post', `/knowledge-bases/${base}/reindex`, inOwnersOrg(member)).expect(403);
    const viewer = await t.join(owner, 'VIEWER', 'Kviewer');
    await t.api('get', '/knowledge-bases', inOwnersOrg(viewer)).expect(403);
  });
});
