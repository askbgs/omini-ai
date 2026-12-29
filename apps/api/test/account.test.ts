import { resolveProvider, syncModels } from '@omniai/ai';
import type { DeleteAccountPreview, MeResponse } from '@omniai/shared';
import { aiConfig, loadEnv } from '@omniai/shared/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { PAYHERE, payhereNote } from '../../../tests/fake-payments.mjs';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { startFakeOpenRouter } from '../../../tests/fake-openrouter.mjs';
import request from 'supertest';
import { AccountService, KEPT } from '../dist/modules/account/account.service.js';
import { codeAt } from '../dist/modules/auth/totp.js';
import { startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>;
type User = Awaited<ReturnType<typeof t.signUp>>;
let admin: User, service: AccountService;
let fake: { state: { payments: { payhere: { cancelled: string[]; subs: Record<string, object>; down: boolean } }; outside: { google: { revoked: string[] } } }; close: () => Promise<void> };
const PASSWORD = 'correct horse battery';
const as = (u: User) => ({ cookie: u.cookie, org: u.org });
const remove = (u: User, body: object = { password: PASSWORD }) => t.api('post', '/users/me/delete', { cookie: u.cookie, body });
const until = async (fn: () => Promise<unknown>) => { for (const end = Date.now() + 8000; ;) { if (await fn()) return; if (Date.now() > end) throw new Error(`timed out: ${fn}`); await new Promise((r) => setTimeout(r, 30)); } };
const gone = (u: User) => until(async () => !(await t.prisma.user.count({ where: { id: u.userId } })));
const count = async (sql: string, id: string) => Number((await t.prisma.$queryRawUnsafe<{ n: bigint }[]>(sql, id))[0]!.n);
const tables = async (column: string) => (await t.prisma.$queryRaw<{ t: string }[]>`SELECT c.table_name::text AS t FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name) WHERE c.table_schema = 'public' AND x.table_type = 'BASE TABLE' AND c.column_name = ${column}`).map((r) => r.t);
/** Something of everything: a chat, a picture, a task, an agent, documents, a connection, a ticket. */
async function fill(u: User) {
  const own = { organizationId: u.org, userId: u.userId }, db = t.prisma, name = `${u.userId}/${u.org}`;
  const c = await db.conversation.create({ data: { ...own, title: 'Secret plans' } });
  await db.conversationMessage.create({ data: { organizationId: u.org, conversationId: c.id, role: 'USER', content: 'my secret' } as never });
  await db.mediaAsset.create({ data: { ...own, kind: 'IMAGE', origin: 'UPLOAD', name: 'me.png', storageKey: `media/${name}.png`, mimeType: 'image/png', size: 1 } });
  await db.personalTask.create({ data: { ...own, title: 'Call mother' } });
  await db.agent.create({ data: { organizationId: u.org, createdById: u.userId, ownerId: u.userId, name: 'Mine', avatar: '🤖' } as never });
  await db.agent.create({ data: { organizationId: u.org, createdById: u.userId, name: 'Ours', avatar: '🤖' } as never });
  await db.supportTicket.create({ data: { ...own, subject: 'Help' } });
  await db.integrationConnection.create({ data: { organizationId: u.org, createdById: u.userId, kind: 'TELEGRAM', name: 'Bot', secret: 'unreadable' } });
  await db.billingProfile.create({ data: { organizationId: u.org, name: u.name, email: u.email, phone: '0771234567', address: '1 Main Street', city: 'Trincomalee', country: 'Sri Lanka', taxNumber: '' } });
}

beforeAll(async () => {
  fake = await startFakeOpenRouter(4556);
  process.env.OPENROUTER_API_KEY = 'sk-test-account';
  t = await startApp();
  await syncModels(t.prisma, await resolveProvider(t.prisma, aiConfig(loadEnv())));
  service = t.app.get(AccountService);
  await t.prisma.user.updateMany({ where: { platformRole: 'ADMIN' }, data: { platformRole: 'USER' } });
  admin = await t.signUp('Acadmin');
  await t.prisma.user.update({ where: { id: admin.userId }, data: { platformRole: 'ADMIN' } });
});
beforeEach(async () => { const keys = await t.redis.keys('rl:*'); if (keys.length) await t.redis.del(...keys); });
afterAll(async () => {
  delete process.env.OPENROUTER_API_KEY;
  await t.prisma.systemSetting.deleteMany({ where: { key: { startsWith: 'billing' } } });
  await t.prisma.plan.updateMany({ where: { key: { not: 'FREE' } }, data: { priceLkrCents: null, priceUsdCents: null } });
  await t.stop(); await fake.close();
});

describe('deleting an account', () => {
  it('needs the password, and a code where two-step login is on', async () => {
    const u = await t.signUp('Careful');
    await t.api('post', '/users/me/delete', { body: { password: PASSWORD } }).expect(401);
    expect((await remove(u, { password: 'wrong' }).expect(400)).body.error.code).toBe('WRONG_PASSWORD');
    expect((await t.api('get', '/users/me/delete', { cookie: u.cookie }).expect(200)).body).toMatchObject({ twoStep: false, workspaces: [{ name: 'Careful', fate: 'delete', plan: null }] });
    const { secret } = (await t.api('post', '/auth/two-step/setup', { cookie: u.cookie, body: { password: PASSWORD } }).expect(200)).body as { secret: string };
    const code = () => codeAt(secret, Math.floor(Date.now() / 30_000));
    await t.api('post', '/auth/two-step/enable', { cookie: u.cookie, body: { code: code() } }).expect(200);
    await t.prisma.user.update({ where: { id: u.userId }, data: { totpLastStep: 0 } });
    expect((await remove(u).expect(400)).body.error.code).toBe('TWO_STEP_CODE');
    expect(await t.prisma.user.findUnique({ where: { id: u.userId } })).toMatchObject({ deletedAt: null, email: u.email });
    await remove(u, { password: PASSWORD, code: code() }).expect(204);
    await gone(u);
  });

  it('leaves nothing of the person behind, except what the books need', async () => {
    const u = await t.signUp('Vanish'), owner = await t.signUp('Stays');
    await fill(u);
    expect((await remove(u).expect(204)).headers['set-cookie']![0]).toMatch(/omniai_session=;/);
    await t.api('get', '/auth/me', { cookie: u.cookie }).expect(401); // at once
    await t.api('post', '/auth/login', { body: { email: u.email, password: PASSWORD } }).expect(401);
    await gone(u);
    for (const table of await tables('organization_id')) if (!KEPT.includes(table)) expect(await count(`SELECT count(*) AS n FROM "${table}" WHERE organization_id = $1::uuid`, u.org), table).toBe(0);
    for (const table of await tables('user_id')) if (table !== 'usage_records') expect(await count(`SELECT count(*) AS n FROM "${table}" WHERE user_id = $1::uuid`, u.userId), table).toBe(0);
    expect(await t.prisma.storageTrash.count({ where: { key: { startsWith: `media/${u.userId}` } } })).toBe(1); // the file goes with the next sweep
    // Neither the address nor the name stands anywhere any more, in no column of no table.
    const words = await t.prisma.$queryRaw<{ t: string; c: string }[]>`SELECT table_name::text AS t, column_name::text AS c FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name) WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND data_type IN ('text', 'jsonb', 'character varying')`;
    for (const { t: table, c } of words) for (const word of [u.email, 'Vanish']) expect(await count(`SELECT count(*) AS n FROM "${table}" WHERE "${c}"::text LIKE '%' || $1 || '%'`, word), `${word} in ${table}.${c}`).toBe(0);
    expect((await t.prisma.organization.findUniqueOrThrow({ where: { id: u.org } })).deletedAt).not.toBeNull();
    expect(await t.prisma.auditLog.count({ where: { actorId: u.userId, action: 'user.deleted' } })).toBe(1);
    await t.api('get', '/auth/me', { cookie: owner.cookie }).expect(200);
  });

  it('gives the address free, but the starting credits only once', async () => {
    const u = await t.signUp('Twice');
    await remove(u).expect(204); await gone(u);
    const r = await t.api('post', '/auth/register', { body: { name: 'Twice', email: u.email, password: PASSWORD }, ip: '10.9.9.9' }).expect(204), cookie = t.cookieOf(r);
    await t.api('post', '/auth/verify-email', { cookie, body: { code: await t.emailCode(u.email) }, ip: '10.9.9.9' }).expect(204);
    const me = (await t.api('get', '/auth/me', { cookie }).expect(200)).body as MeResponse;
    expect((await t.api('get', '/billing/credits', { cookie, org: me.organizations[0]!.id }).expect(200)).body.available).toBe(0);
  });

  it('does not leave others without an owner, and touches only what is private in their workspace', async () => {
    const owner = await t.signUp('Olga'), member = await t.join(owner, 'MEMBER', 'Mano'), at = { ...member, org: owner.org };
    await fill(at);
    expect((await t.api('get', '/users/me/delete', { cookie: owner.cookie }).expect(200)).body).toMatchObject({ workspaces: [{ fate: 'blocked' }] } satisfies { workspaces: Partial<DeleteAccountPreview['workspaces'][number]>[] });
    expect((await remove(owner).expect(409)).body.error).toMatchObject({ code: 'ACCOUNT_OWNER', details: [{ message: 'Olga' }] });
    await remove(member).expect(204); await gone(member);
    expect(await t.prisma.organizationMember.count({ where: { organizationId: owner.org } })).toBe(1);
    expect((await t.prisma.agent.findMany({ where: { organizationId: owner.org } })).map((a) => a.name)).toEqual(['Ours']);
    expect(await t.prisma.conversation.count({ where: { organizationId: owner.org } })).toBe(0);
    expect(await t.prisma.integrationConnection.count({ where: { organizationId: owner.org } })).toBe(1); // belongs to the workspace
    expect(JSON.stringify(await t.prisma.auditLog.findMany({ where: { organizationId: owner.org } }))).not.toMatch(/Mano|mano\./);
    expect(JSON.stringify(await t.prisma.auditLog.findMany({ where: { organizationId: owner.org } }))).toContain('Olga');
    await remove(owner).expect(204); await gone(owner); // now nobody else is in it
  });

  it('stops a paid plan at the gateway, also when that takes two tries, and keeps the invoice', async () => {
    const u = await t.signUp('Payer'), root = { cookie: admin.cookie };
    await t.prisma.plan.update({ where: { key: 'PRO' }, data: { priceLkrCents: 990_000 } });
    await t.api('put', '/admin/billing/settings/payhere', { ...root, body: PAYHERE }).expect(204);
    await t.api('put', '/billing/profile', { ...as(u), body: { name: 'Payer', email: u.email, phone: '0771234567', address: '1 Main Street', city: 'Trincomalee', country: 'Sri Lanka', taxNumber: '' } }).expect(204);
    const buy = () => t.api('post', '/billing/checkout', { ...as(u), body: { currency: 'LKR', gateway: 'PAYHERE', kind: 'PLAN', plan: 'PRO' } }).expect(200);
    const open = (await buy()).body, o = (await buy()).body;
    await request(t.app.getHttpServer()).post('/api/v1/billing/webhooks/payhere').type('form').send(payhereNote(o.fields, { payment_id: 'PA1', subscription_id: 'SA1', message_type: 'AUTHORIZATION_SUCCESS' })).expect(200);
    await until(async () => (await t.prisma.subscription.findUniqueOrThrow({ where: { organizationId: u.org } })).gateway === 'PAYHERE');
    expect((await t.api('get', '/users/me/delete', { cookie: u.cookie }).expect(200)).body.workspaces[0]).toMatchObject({ plan: 'PRO' });
    fake.state.payments.payhere.down = true;
    await remove(u).expect(204); await gone(u);
    fake.state.payments.payhere.down = false;
    expect(await t.prisma.gatewayCancellation.findFirst({ where: { gatewaySubscriptionId: 'SA1' } })).toMatchObject({ doneAt: null });
    const { BillingService } = await import('../dist/modules/billing/billing.service.js');
    await t.app.get(BillingService).sweep();
    expect(fake.state.payments.payhere.cancelled).toContain('SA1');
    expect(await t.prisma.invoice.findUnique({ where: { id: open.invoiceId } })).toBeNull(); // never paid
    expect(await t.prisma.invoice.findUnique({ where: { id: o.invoiceId } })).toMatchObject({ status: 'PAID', createdById: null, buyer: { name: 'Payer' } });
  });

  it('withdraws the permission at Google', async () => {
    const u = await t.signUp('Googler');
    await t.api('put', '/admin/google', { cookie: admin.cookie, body: { clientId: '1-a.apps.googleusercontent.com', clientSecret: 'google-secret-123' } }).expect(204);
    const { url } = (await t.api('post', '/integrations/google/start', { ...as(u), body: { services: ['sheets'] } }).expect(200)).body, back = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')!);
    await t.api('get', `${back.pathname.replace('/api/v1', '')}${back.search}`, { cookie: u.cookie }).expect(302);
    expect(await t.prisma.integrationConnection.count({ where: { organizationId: u.org, kind: 'GOOGLE' } })).toBe(1);
    const before = fake.state.outside.google.revoked.length;
    await remove(u).expect(204); await gone(u);
    expect(fake.state.outside.google.revoked).toHaveLength(before + 1);
    await t.prisma.systemSetting.deleteMany({ where: { key: 'google' } });
  });

  it('finishes what was interrupted', async () => {
    const u = await t.signUp('Halfway');
    await fill(u);
    await t.prisma.user.update({ where: { id: u.userId }, data: { deletedAt: new Date(Date.now() - 120_000) } });
    await t.prisma.organization.update({ where: { id: u.org }, data: { deletedAt: new Date() } });
    await Promise.all([service.sweep(), service.sweep()]);
    await gone(u);
    expect(await t.prisma.conversation.count({ where: { organizationId: u.org } })).toBe(0);
    await service.purge(admin.userId); // not deleted, so nothing happens
    expect(await t.prisma.user.count({ where: { id: admin.userId } })).toBe(1);
  });

  it('keeps one administrator', async () => {
    expect((await remove(admin).expect(409)).body.error.code).toBe('LAST_ADMIN');
    const other = await t.signUp('Second');
    await t.prisma.user.update({ where: { id: other.userId }, data: { platformRole: 'ADMIN' } });
    const both = await Promise.all([remove(admin), remove(other)]);
    expect(both.map((r) => r.status).sort()).toEqual([204, 409]);
  });
});

it('lets the activity log forget a person, and nothing else', async () => {
  const u = await t.signUp('Logged'), row = await t.prisma.auditLog.findFirstOrThrow({ where: { actorId: u.userId, action: 'org.created' } }), change = (data: object) => t.prisma.auditLog.update({ where: { id: row.id }, data });
  for (const data of [{ action: 'org.updated' }, { actorName: 'Somebody' }, { actorId: null }, { ipAddress: '1.2.3.4' }, { metadata: {} }, { metadata: { name: 'Other' } }, { metadata: { name: '…', more: '…' } }, { createdAt: new Date() }]) await expect(change(data), JSON.stringify(data)).rejects.toThrow();
  await change({ actorName: null, ipAddress: null, metadata: { name: '…' } });
  await expect(change({ actorName: 'Logged' })).rejects.toThrow(); // not back again
  await expect(t.prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow();
});
