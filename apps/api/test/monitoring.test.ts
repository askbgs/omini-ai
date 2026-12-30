import { clean, ErrorLog } from '@omniai/database';
import { BACKUP_SETTING, type AdminHealth, type ErrorItem, type NotificationItem } from '@omniai/shared';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Metrics } from '../dist/common/metrics.js';
import { ERRORS } from '../dist/common/tokens.js';
import { MonitoringService } from '../dist/modules/monitoring/monitoring.service.js';
import { Watch } from '../dist/modules/monitoring/watch.js';
import { PlatformService } from '../dist/modules/platform/platform.service.js';
import { startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>, admin: Awaited<ReturnType<typeof t.signUp>>, user: typeof admin, watch: Watch, log: ErrorLog, metrics: Metrics, platform: PlatformService;
let queues: { name: string; ok: boolean }[] = [];
const root = () => ({ cookie: admin.cookie });
const notes = async () => (await t.prisma.notification.findMany({ where: { userId: admin.userId, type: { in: ['health.open', 'health.closed', 'errors.new'] } }, orderBy: { createdAt: 'asc' } })) as unknown as NotificationItem[];
const open = () => t.prisma.incident.findMany({ where: { closedAt: null } });

beforeAll(async () => {
  process.env.LOG_LEVEL = 'error'; // a silent logger tells nobody, not even the error log
  t = await startApp();
  admin = await t.signUp('Mboss'); user = await t.signUp('Mnila');
  await t.prisma.user.update({ where: { id: admin.userId }, data: { platformRole: 'ADMIN' } });
  watch = t.app.get(Watch); log = t.app.get(ERRORS); metrics = t.app.get(Metrics); platform = t.app.get(PlatformService);
  // Other tests set balances by hand. An entry for the difference makes them true again, as in real life.
  await t.prisma.$executeRaw`INSERT INTO credit_transactions (organization_id, wallet_id, type, amount, balance_after, idempotency_key)
    SELECT organization_id, id, 'ADMIN_ADJUSTMENT', balance - total, balance, 'made-true' FROM (SELECT w.*, (SELECT coalesce(sum(amount), 0) FROM credit_transactions c WHERE c.wallet_id = w.id) AS total FROM credit_wallets w) x WHERE balance <> total`;
  platform.queueHealth = async () => queues as never; // no worker runs beside the tests
});
beforeEach(async () => {
  queues = [{ name: 'email', ok: true }];
  await t.prisma.incident.deleteMany(); await log.flush(); await t.prisma.errorGroup.deleteMany(); await t.prisma.notification.deleteMany(); await t.prisma.usageRecord.deleteMany();
  const keys = [...(await t.redis.keys('watch:*')), ...(await t.redis.keys('m:*')), ...(await t.redis.keys('rl:*'))]; if (keys.length) await t.redis.del(keys);
});
afterAll(async () => { await t.prisma.incident.deleteMany(); await t.prisma.errorGroup.deleteMany(); await t.stop(); });

describe('errors', () => {
  it('are cleaned of everything that belongs to somebody', () => {
    const dirty = 'nila@example.lk called https://a.lk/reset?token=abc with +94 77 123 4567, key sk-or-v1-0123456789abcdef0123456789, postgres://me:secret@db/x, 0b9d8a52-3f0c-4e0e-9a51-0f6b1c1d2e3f, "my private question about something"';
    const said = clean(dirty);
    for (const secret of ['nila@', 'token=', '123 4567', 'sk-or', 'secret', '0b9d8a52', 'private question']) expect(said).not.toContain(secret);
    expect(clean('PlatformAdminControllerWithLongName failed at row 12')).toBe('PlatformAdminControllerWithLongName failed at row 12');
  });

  it('of one kind are one row with a number, and come from any log line', async () => {
    const mine = new ErrorLog('api'), out: string[] = [], logger = pino({ hooks: mine.hooks }, { write: (s: string) => void out.push(s) });
    mine.start(t.prisma);
    for (let i = 0; i < 40; i++) logger.error({ err: new TypeError(`row ${i} of ${user.email} is broken`), queue: 'media', requestId: `request-${i}` }, 'job failed');
    logger.warn({ err: new Error('only a warning') }, 'x');
    await mine.stop();
    const rows = await t.prisma.errorGroup.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ service: 'api', name: 'TypeError', count: 40, place: 'media', requestId: 'request-39' });
    expect(rows[0]!.message).toContain('[email]');
    expect(rows[0]!.stack).toContain('monitoring.test');
    expect(out).toHaveLength(41); // the log line itself is not lost
  });

  it('do not repeat what somebody typed into the database', async () => {
    const mine = new ErrorLog('api'); mine.start(t.prisma);
    await t.prisma.user.create({ data: { email: 'secret-person', name: 'Secret Name', wrong: 1 } as never }).catch((e: Error) => mine.record(e));
    await mine.stop();
    const [row] = await t.prisma.errorGroup.findMany();
    expect(JSON.stringify(row)).not.toMatch(/Secret Name|secret-person/);
    expect(row!.message).toContain('Unknown argument');
  });

  it('wait while the database is away, and open again when they return after being solved', async () => {
    const mine = new ErrorLog('api');
    mine.record({ name: 'Error', message: 'early' });
    await mine.flush(); // not connected yet
    mine.start(t.prisma); await mine.flush();
    const [first] = (await t.api('get', '/admin/errors', root()).expect(200)).body as ErrorItem[];
    expect(first).toMatchObject({ message: 'early', count: 1 });
    await t.api('post', `/admin/errors/${first!.id}/solve`, root()).expect(204);
    expect((await t.api('get', '/admin/errors', root()).expect(200)).body).toEqual([]);
    expect((await t.api('get', '/admin/errors?state=solved', root()).expect(200)).body).toHaveLength(1);
    mine.record({ name: 'Error', message: 'early' }); await mine.stop();
    expect(((await t.api('get', '/admin/errors', root()).expect(200)).body as ErrorItem[])[0]).toMatchObject({ count: 2, solvedAt: null });
  });

  it('in browsers can be sent by anyone, but not without end', async () => {
    const send = (body: object, ip: string) => t.api('post', '/client-errors', { body, ip });
    await send({ name: 'TypeError', message: 'x is undefined', stack: 'at a (http://localhost:3000/_next/a.js?dpl=1:2:3)', place: '/invite/abcdefghij0123456789abcdefghij?token=1' }, '10.20.0.1').expect(204);
    await send({ message: '' }, '10.20.0.2').expect(400);
    await log.flush();
    const [row] = await t.prisma.errorGroup.findMany();
    expect(row).toMatchObject({ service: 'browser', place: '/invite/[token]' });
    let last = 204;
    for (let i = 0; i < 25; i++) last = (await send({ message: `m${i}` }, '10.20.0.3')).status;
    expect(last).toBe(429);
    await t.prisma.errorGroup.deleteMany();
    await t.prisma.errorGroup.createMany({ data: Array.from({ length: 300 }, (_, i) => ({ fingerprint: `f${i}`, service: 'browser', name: 'E', message: 'm' })) });
    log.record({ name: 'E', message: 'one kind too many' }, 'browser'); log.record({ name: 'E', message: 'ours' });
    await log.flush();
    expect(await t.prisma.errorGroup.count({ where: { service: 'browser' } })).toBe(300);
    expect(await t.prisma.errorGroup.count({ where: { service: 'api' } })).toBe(1);
  });

  it('that nobody expected reach the log, chosen answers do not', async () => {
    const real = platform.overview.bind(platform);
    platform.overview = async () => { throw new RangeError('surprise'); };
    const res = await t.api('get', '/admin/overview', root()).expect(500);
    platform.overview = real;
    expect(res.text).not.toContain('surprise');
    await t.api('get', '/admin/users/not-an-id', root()).expect(400);
    await log.flush();
    const rows = await t.prisma.errorGroup.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'RangeError', message: 'surprise', place: 'GET /api/v1/admin/overview', requestId: res.headers['x-request-id'] });
  });
});

describe('figures', () => {
  it('count answers by route, never by address', async () => {
    await metrics.flush(); await t.redis.del(await t.redis.keys('m:*').then((k) => (k.length ? k : ['none'])));
    for (let i = 0; i < 3; i++) await t.api('get', `/admin/users/${user.userId}`, root()).expect(200);
    await t.api('get', '/no/such/page', root()).expect(404);
    await metrics.flush();
    const h = (await t.api('get', '/admin/health', root()).expect(200)).body as AdminHealth;
    expect(h.api).toMatchObject({ requests: 3, failed: 0 });
    expect(h.api.slowest).toEqual([expect.objectContaining({ route: 'GET /admin/users/:id', requests: 3 })]);
    expect(h.api.p95).toBeGreaterThan(0);
    expect(h.api.hours).toHaveLength(24);
    expect(h.database.bytes).toBeGreaterThan(1_000_000);
  });
  it('say how fast 95 of 100 answers were', async () => {
    await metrics.flush(); await t.redis.del(await t.redis.keys('m:*'));
    for (let i = 0; i < 95; i++) metrics.hit('GET /a', 200, 30);
    for (let i = 0; i < 5; i++) metrics.hit('GET /b', 500, 3000);
    metrics.hit('POST /stream', 200, null);
    await metrics.flush();
    const h = await t.app.get(MonitoringService).health();
    expect(h.api).toMatchObject({ requests: 101, failed: 5, p50: 50, p95: 50 });
    expect(h.api.slowest[0]).toMatchObject({ route: 'GET /b', p95: 3200, failed: 5 });
  });
});

describe('the watch', () => {
  it('reports what lasts, once, and says when it is over', async () => {
    await watch.look();
    expect(await open()).toEqual([]);
    queues = [{ name: 'email', ok: false }, { name: 'media', ok: false }];
    await watch.look();
    expect(await open()).toEqual([]); // one bad minute
    await watch.look(); await watch.look(); await watch.look();
    expect(await open()).toMatchObject([{ what: 'queues', detail: { names: 'email, media', count: 2 } }]);
    expect((await notes()).map((n) => n.type)).toEqual(['health.open']);
    queues = [{ name: 'email', ok: true }];
    await watch.look(); expect(await open()).toHaveLength(1);
    await watch.look(); expect(await open()).toEqual([]);
    expect((await notes()).map((n) => n.type)).toEqual(['health.open', 'health.closed']);
  });
  it('sees many failed requests and a failing AI service', async () => {
    for (let i = 0; i < 100; i++) metrics.hit('GET /a', i < 9 ? 500 : 200, 10);
    await metrics.flush(); await watch.look();
    expect(await open()).toEqual([]); // nine are not many yet
    metrics.hit('GET /a', 503, 10); await metrics.flush();
    await t.prisma.usageRecord.createMany({ data: Array.from({ length: 6 }, (_, i) => ({ organizationId: user.org, userId: user.userId, module: 'chat', provider: 'OPENROUTER', model: 'x', status: i ? 'FAILED' as const : 'COMPLETE' as const, errorCode: i ? 'AI_NO_FUNDS' : null, durationMs: 1, requestId: 'r' })) });
    await watch.look();
    expect((await open()).sort((a, b) => a.what.localeCompare(b.what))).toMatchObject([{ what: 'ai', detail: { failed: 5, code: 'AI_NO_FUNDS' } }, { what: 'api', detail: { failed: 10, percent: 10 } }]);
  });
  it('finds a wallet that does not add up', async () => {
    await watch.look();
    expect(await open()).toEqual([]);
    await t.redis.del('watch:ledger-hour');
    await t.prisma.creditWallet.update({ where: { organizationId: user.org }, data: { balance: { increment: 1 } } });
    await watch.look();
    expect(await open()).toMatchObject([{ what: 'ledger', detail: { count: 1 } }]);
    await t.prisma.creditWallet.update({ where: { organizationId: user.org }, data: { balance: { decrement: 1 } } });
    expect(await platform.wrongWallets(null)).toBe(0);
  });
  it('misses a backup that is older than a day', async () => {
    const env = (watch as unknown as { env: { S3_BUCKET?: string } }).env, before = env.S3_BUCKET;
    env.S3_BUCKET = 'x';
    const last = (hours: number) => { const value = { items: [{ key: 'k', at: new Date(Date.now() - hours * 3_600_000).toISOString(), bytes: 1, tables: 1 }], error: null }; return t.prisma.systemSetting.upsert({ where: { key: BACKUP_SETTING }, create: { key: BACKUP_SETTING, value }, update: { value } }); };
    await last(25); await watch.look(); expect(await open()).toEqual([]);
    await last(27); await watch.look(); expect(await open()).toMatchObject([{ what: 'backup', detail: { hours: 27 } }]);
    await t.prisma.systemSetting.delete({ where: { key: BACKUP_SETTING } }); env.S3_BUCKET = before;
  });
  it('tells about new kinds of errors together, not one by one', async () => {
    for (let i = 0; i < 3; i++) log.record({ name: 'Error', message: `kind ${'abc'[i]}` });
    log.record({ name: 'Error', message: 'from a phone' }, 'browser');
    await log.flush(); await watch.look();
    expect(await notes()).toMatchObject([{ type: 'errors.new', params: { count: 3 } }]);
    log.record({ name: 'Error', message: 'kind d' }); await log.flush(); await watch.look();
    expect(await notes()).toHaveLength(1); // the next message waits a quarter of an hour
  });
});

describe('who may see it', () => {
  it('staff only, and only administrators mark errors as solved', async () => {
    for (const p of ['/admin/health', '/admin/errors']) { await t.api('get', p, { cookie: user.cookie }).expect(403); await t.api('get', p).expect(401); }
    await t.prisma.user.update({ where: { id: user.userId }, data: { platformRole: 'SUPPORT' } });
    await t.api('get', '/admin/errors', { cookie: user.cookie }).expect(200);
    await t.api('post', `/admin/errors/${user.userId}/solve`, { cookie: user.cookie }).expect(403);
    await t.prisma.user.update({ where: { id: user.userId }, data: { platformRole: 'USER' } });
  });
  it('the outside learns only whether everything answers', async () => {
    platform.workerAlive = async () => false;
    const res = await t.api('get', '/status').expect(503);
    expect(res.body).toEqual({ status: 'degraded' });
    platform.workerAlive = async () => true;
    expect((await t.api('get', '/status').expect(200)).body).toEqual({ status: 'ok' });
  });
});
