import { CreditsService, withTenant, type Tx } from '@omniai/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMaintenance } from '../../worker/src/maintenance.js';
import { startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>;
const credits = new CreditsService();
let org: string, cookie: string;
const run = <T>(fn: (tx: Tx) => Promise<T>) => withTenant(t.prisma, org, fn);
const wallet = () => t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: org } });
const hold = (key: string, amount: bigint, ttlMs?: number) => run((tx) => credits.reserve(tx, org, { amount, module: 'images', idempotencyKey: key, ttlMs }));

beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());
beforeEach(async () => { ({ org, cookie } = await t.signUp('Wallet')); }); // starts with 500 000 millicredits

describe('credit ledger', () => {
  it('never oversells when many jobs reserve at once', async () => {
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => hold(`job-${i}`, 60_000n)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(8); // 8 x 60 = 480 of 500
    expect(await wallet()).toMatchObject({ balance: 500_000n, reserved: 480_000n });
  });

  it('charges the real cost once, however often settlement is retried', async () => {
    const r = await hold('job', 100_000n);
    expect((await hold('job', 100_000n)).id).toBe(r.id); // same key, same hold
    await Promise.all([1, 2, 3].map(() => run((tx) => credits.settle(tx, org, r.id, 40_000n))));
    expect(await wallet()).toMatchObject({ balance: 460_000n, reserved: 0n });
    await run((tx) => credits.release(tx, org, r.id)); // too late, no effect
    expect(await wallet()).toMatchObject({ balance: 460_000n, reserved: 0n });
  });

  it('returns a released hold in full', async () => {
    const r = await hold('fail', 100_000n);
    await run((tx) => credits.release(tx, org, r.id));
    expect(await wallet()).toMatchObject({ balance: 500_000n, reserved: 0n });
  });

  it('never goes negative or spends another job\'s hold when a cost overruns', async () => {
    const r = await hold('a', 100_000n);
    await hold('b', 300_000n);
    await run((tx) => credits.settle(tx, org, r.id, 900_000n)); // only 200k is free to take
    expect(await wallet()).toMatchObject({ balance: 300_000n, reserved: 300_000n });
    const entry = await t.prisma.creditTransaction.findFirstOrThrow({ where: { reservationId: r.id } });
    expect(entry.metadata).toMatchObject({ shortfall: '700000' });
  });

  it('keeps the ledger append-only and equal to the balance', async () => {
    const r = await hold('x', 50_000n);
    await run((tx) => credits.settle(tx, org, r.id, 50_000n));
    await expect(t.prisma.creditTransaction.updateMany({ where: { organizationId: org }, data: { amount: 1n } })).rejects.toThrow(/append-only/);
    await expect(t.prisma.creditTransaction.deleteMany({ where: { organizationId: org } })).rejects.toThrow(/append-only/);
    const sum = await t.prisma.creditTransaction.aggregate({ where: { organizationId: org }, _sum: { amount: true } });
    expect(sum._sum.amount).toBe((await wallet()).balance);
  });

  it('frees holds left behind by dead jobs', async () => {
    await hold('dead', 100_000n, -1);
    await runMaintenance(t.prisma);
    expect(await wallet()).toMatchObject({ balance: 500_000n, reserved: 0n });
  });

  it('pages through transactions', async () => {
    for (const k of ['1', '2', '3']) await run((tx) => credits.grant(tx, org, 1000n, 'ADMIN_ADJUSTMENT', k));
    const first = (await t.api('get', '/billing/transactions?limit=3', { cookie, org }).expect(200)).body;
    const second = (await t.api('get', `/billing/transactions?limit=3&cursor=${first.nextCursor}`, { cookie, org }).expect(200)).body;
    expect(first.items).toHaveLength(3);
    expect(second).toMatchObject({ items: [{ amount: 500, type: 'PROMOTIONAL_ALLOCATION' }], nextCursor: null });
  });
});
