import type { WaAnalytics, WaConnectionItem, WaContactItem, WaConversationDetail, WaConversationItem, WaMessageItem, WaSettings, WaTemplateItem } from '@omniai/shared';
import { withTenant } from '@omniai/database';
import { waPhone, waSettingsSchema, waTemplateSchema } from '@omniai/shared';
import { aiConfig, loadEnv, Storage } from '@omniai/shared/server';
import { resolveProvider, syncModels } from '@omniai/ai';
import { existsSync } from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { picture } from '../../../tests/fake-media.mjs';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { incoming, META, newMetaState, sign, statusReport } from '../../../tests/fake-meta.mjs';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { startFakeOpenRouter } from '../../../tests/fake-openrouter.mjs';
import { ConnectionsService, startOfDay } from '../dist/modules/whatsapp/connections.service.js';
import { IncomingService } from '../dist/modules/whatsapp/incoming.service.js';
import { isOpen, optWord, toWhatsApp } from '../dist/modules/whatsapp/webhook.js';
import { indexDocument } from '../../worker/src/knowledge.js';
import { sweepMedia } from '../../worker/src/media.js';
import { startApp } from './helpers.js';

interface Sent { to?: string; recipient?: string; type: string; text?: { body: string }; template?: { name: string; language: { code: string }; components?: unknown[] }; image?: { id: string } }
interface Meta { sent: Sent[]; reads: { message_id: string; typing_indicator?: object }[]; calls: { method: string; path: string; body: Record<string, unknown> }[]; uploads: Buffer[]; appWebhook: string | null; accountWebhook: string | null; accounts: string[]; slow: number; expired?: boolean; registered?: boolean; verify?: unknown }
let t: Awaited<ReturnType<typeof startApp>>;
let fake: { state: { meta: Meta; requests: { model: string; messages: { role: string; content: string | { type: string; text?: string }[] }[]; tools?: unknown }[]; files: Map<string, { body: Buffer }> }; close: () => Promise<void> };
type User = Awaited<ReturnType<typeof t.signUp>>;
let owner: User, member: User, outsider: User, agentId: string, connectionId: string, numberId: string, kb: string, modelId: string;
const as = (u: User) => ({ cookie: u.cookie, org: u.org });
const inOrg = (u: User) => ({ cookie: u.cookie, org: owner.org });
const TOKEN = 'EAAG-good-token-000000000';
const connect = (body: object = {}, who = as(owner)) => t.api('post', '/whatsapp/connections', { ...who, body: { accessToken: TOKEN, appSecret: META.secret, ...body } });
const post = (payload: object, signature?: string | null, id = connectionId) => {
  const raw = JSON.stringify(payload);
  const r = request(t.app.getHttpServer()).post(`/api/v1/whatsapp/webhook/${id}`).set('content-type', 'application/json');
  return (signature === null ? r : r.set('x-hub-signature-256', signature ?? sign(raw))).send(raw);
};
const until = async <T>(fn: () => Promise<T | null | undefined | false>, ms = 6000): Promise<T> => { for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${fn.toString().slice(0, 200)}`); await new Promise((r) => setTimeout(r, 40)); } };
/** A customer writes. */
const say = async (from: string, text: string, more: object = {}) => { await post(incoming({ from, text, ...more })).expect(200); };
const inbox = async (q = '', who = as(owner)) => (await t.api('get', `/whatsapp/conversations?${q}`, who).expect(200)).body.items as WaConversationItem[];
const thread = async (phone: string) => { const t_ = await until(async () => (await inbox(`q=${phone}`))[0]); return t_; };
const detail = async (id: string) => (await t.api('get', `/whatsapp/conversations/${id}`, as(owner)).expect(200)).body as WaConversationDetail;
const messages = async (id: string, who = as(owner)) => ((await t.api('get', `/whatsapp/conversations/${id}/messages?limit=50`, who).expect(200)).body.items as WaMessageItem[]).reverse();
const answers = (id: string, n = 1) => until(async () => { const all = (await messages(id)).filter((m) => m.author === 'AI' && m.status !== 'PENDING'); return all.length >= n && all; });
const settle = () => new Promise((r) => setTimeout(r, 700));
const sentTo = (phone: string) => fake.state.meta.sent.filter((s) => s.to === phone).map((s) => s.text?.body ?? s.type);
const wallet = async () => Number((await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: owner.org } })).balance);
const configure = (settings: Partial<WaSettings> = {}, agent: string | null = agentId) => t.api('patch', `/whatsapp/numbers/${numberId}`, { ...as(owner), body: { agentId: agent, settings: { away: '', handover: 'A colleague will answer.', ...settings } } });
let phones = 94_770_000_000;
const newPhone = () => String(++phones);

beforeAll(async () => {
  fake = await startFakeOpenRouter(4556);
  process.env.OPENROUTER_API_KEY = 'sk-test-whatsapp';
  IncomingService.replyDelayMs = 150;
  t = await startApp();
  await t.prisma.providerCredential.deleteMany();
  await syncModels(t.prisma, await resolveProvider(t.prisma, aiConfig(loadEnv())));
  modelId = (await t.prisma.aiModel.findFirstOrThrow({ where: { externalId: 'google/test-flash' } })).id;
  owner = await t.signUp('Wowner');
  member = await t.join(owner, 'MEMBER', 'Wmember');
  outsider = await t.signUp('Woutsider');
  fake.state.meta.verify = async (address: string, token: string) => {
    const u = new URL(address);
    const r = await request(t.app.getHttpServer()).get(u.pathname).query({ 'hub.mode': 'subscribe', 'hub.challenge': '1158201444', 'hub.verify_token': token });
    return r.status === 200 && r.text === '1158201444';
  };
  kb = (await t.api('post', '/knowledge-bases', { ...as(owner), body: { name: 'Shop' } }).expect(201)).body.id;
  agentId = (await t.api('post', '/agents', { ...as(owner), body: { name: 'Nila', visibility: 'WORKSPACE', config: { instructions: 'You sell tea.', modelId, knowledgeBaseIds: [kb], tools: ['calculator', 'memory'] } } }).expect(201)).body.id;
});
beforeEach(async () => { await t.prisma.creditWallet.updateMany({ data: { balance: 500_000n, planBalance: 0 } }); const keys = await t.redis.keys('rl:*'); if (keys.length) await t.redis.del(...keys); });
afterAll(async () => { delete process.env.OPENROUTER_API_KEY; await t.stop(); await fake.close(); });

describe('connecting', () => {
  it('explains each thing that can be wrong', async () => {
    const code = async (body: object) => (await connect(body)).body.error;
    expect((await code({ appSecret: 'nope' })).code).toBe('VALIDATION_FAILED');
    expect((await code({ accessToken: 'EAAG-wrong-token-0000000' })).code).toBe('WA_TOKEN_INVALID');
    expect((await code({ appSecret: 'b'.repeat(32) })).code).toBe('WA_SECRET_INVALID');
    expect((await code({ accessToken: 'EAAG-noscope-token-0000000' })).code).toBe('WA_PERMISSIONS');
    fake.state.meta.accounts = [];
    expect((await code({})).code).toBe('WA_ACCOUNT_UNKNOWN');
    fake.state.meta.accounts = [META.waba];
    const { verify } = fake.state.meta;
    fake.state.meta.verify = async () => false;
    expect((await code({})).code).toBe('WA_WEBHOOK_FAILED');
    fake.state.meta.verify = verify;
    expect(await t.prisma.whatsappConnection.count()).toBe(0);
    await connect({}, inOrg(member)).expect(403);
  });

  it('asks before it takes messages away from another system', async () => {
    fake.state.meta.appWebhook = 'https://n8n.example/webhook/shop';
    const res = await connect().expect(409);
    expect(res.body.error).toMatchObject({ code: 'WA_WEBHOOK_TAKEN', details: [{ message: 'n8n.example' }] });
    ({ id: connectionId } = (await connect({ replace: true }).expect(201)).body);
    // The other system keeps the app's webhook for its other accounts.
    expect(fake.state.meta.appWebhook).toBe('https://n8n.example/webhook/shop');
    expect(fake.state.meta.accountWebhook).toBe(`http://localhost:3000/api/v1/whatsapp/webhook/${connectionId}`);
    await t.api('delete', `/whatsapp/connections/${connectionId}`, as(owner)).expect(204);
    expect(fake.state.meta.accountWebhook).toBeNull();
    fake.state.meta.appWebhook = null;
  });

  it('connects with token and secret alone, and stores neither in plain text', async () => {
    const again = (await connect().expect(201)).body.id;
    expect(again).toBe(connectionId); // the earlier history belongs to the same account
    const [c] = (await t.api('get', '/whatsapp/connections', as(owner)).expect(200)).body as WaConnectionItem[];
    expect(c).toMatchObject({ name: 'Trinco Tea Shop', status: 'CONNECTED', tokenExpiresAt: null, numbers: [{ displayNumber: '+94 77 123 4567', name: 'Trinco Tea Shop', quality: 'GREEN', isRegistered: true, agentId: null }] });
    numberId = c!.numbers[0]!.id;
    expect(JSON.stringify(c)).not.toContain(TOKEN);
    const row = await t.prisma.whatsappConnection.findUniqueOrThrow({ where: { id: connectionId } });
    expect(JSON.stringify(row)).not.toMatch(new RegExp(`${TOKEN}|${META.secret}|${c!.verifyToken}`));
    await t.api('get', '/whatsapp/connections', inOrg(member)).expect(403);
    expect((await connect({}, as(outsider)).expect(409)).body.error.code).toBe('WA_ACCOUNT_IN_USE');
    const list = (await t.api('get', '/whatsapp/templates', inOrg(member)).expect(200)).body as WaTemplateItem[];
    expect(list.map((x) => [x.name, x.blanks, x.sendable])).toEqual([['new_year_offer', 0, false], ['order_ready', 2, true], ['photo_offer', 0, false]]);
  });
});

describe('the door', () => {
  it('answers only the agreed word, and accepts only signed deliveries', async () => {
    const [c] = (await t.api('get', '/whatsapp/connections', as(owner)).expect(200)).body as WaConnectionItem[];
    const ask = (token: string, challenge = '42') => request(t.app.getHttpServer()).get(`/api/v1/whatsapp/webhook/${connectionId}`).query({ 'hub.mode': 'subscribe', 'hub.challenge': challenge, 'hub.verify_token': token });
    expect((await ask(c!.verifyToken!).expect(200)).text).toBe('42');
    await ask('wrong').expect(403);
    await ask(c!.verifyToken!, '<script>').expect(403);
    const p = incoming({ from: newPhone(), text: 'forged' });
    await post(p, null).expect(403);
    await post(p, sign(JSON.stringify(p), 'b'.repeat(32))).expect(403);
    await post({ ...p, extra: 1 }, sign(JSON.stringify(p))).expect(403);
    await post(p, undefined, '00000000-0000-4000-8000-000000000000').expect(403);
    await settle();
    expect(await t.prisma.whatsappWebhookEvent.count()).toBe(0);
    expect(await t.prisma.whatsappMessage.count()).toBe(0);
  });

  it('keeps a message once, however often Meta sends it, and survives odd content', async () => {
    const from = newPhone();
    const p = incoming({ from, text: 'Hello\u0000 there', id: 'wamid.once' });
    await Promise.all([post(p).expect(200), post(p).expect(200), post(p).expect(200)]);
    await post({ ...p, again: true }).expect(200); // same message in a different delivery
    const c = await thread(from);
    await settle();
    expect(await messages(c.id)).toMatchObject([{ text: 'Hello there', author: 'CUSTOMER', status: 'RECEIVED' }]);
    await post({ object: 'whatsapp_business_account', entry: [{ id: META.waba, changes: [{ field: 'messages', value: { metadata: { phone_number_id: META.phone }, messages: [{ odd: 1 }, null] } }, { field: 'something_new', value: 7 }] }] }).expect(200);
    await post({ hello: 'world' }).expect(200);
    await until(async () => (await t.prisma.whatsappWebhookEvent.count({ where: { processedAt: null } })) === 0);
    // Without an assistant it waits for a person, and people are told once.
    expect(c).toMatchObject({ handler: 'PERSON', unread: 1, contact: { name: 'Kumar', phone: from } });
    await say(from, 'Anyone?');
    await until(async () => (await inbox('view=needsPerson'))[0]?.unread === 2);
    await settle();
    expect(await t.prisma.notification.count({ where: { userId: member.userId, type: 'whatsapp.needsPerson' } })).toBe(1);
  });

  it('knows people who hide their number, and joins both when the number shows up', async () => {
    const userId = 'LK.13491208655302741918';
    await post(incoming({ userId, username: 'nila.tea', name: 'Nila', text: 'hidden' })).expect(200);
    const c = await until(async () => (await inbox('q=nila.tea'))[0]);
    expect(c.contact).toMatchObject({ name: 'Nila', phone: null, username: 'nila.tea' });
    await t.api('post', '/whatsapp/messages', { ...as(owner), body: { conversationId: c.id, text: 'Hi Nila' } }).expect(201);
    expect(fake.state.meta.sent.at(-1)).toMatchObject({ recipient: userId, text: { body: 'Hi Nila' } });
    expect(fake.state.meta.sent.at(-1)!.to).toBeUndefined();
    const from = newPhone();
    await post(incoming({ userId, from, name: 'Nila', text: 'visible now' })).expect(200);
    await until(async () => (await messages(c.id)).length === 3);
    expect((await detail(c.id)).contact.phone).toBe(from);
    expect(await t.prisma.whatsappContact.count({ where: { waUserId: userId } })).toBe(1);
  });
});

describe('the assistant', () => {
  beforeAll(async () => { await configure().expect(204); });

  it('answers from shared documents, charges for it, and has no tools', async () => {
    await t.api('post', `/knowledge-bases/${kb}/documents`, as(owner)).attach('file', Buffer.from('Green tea costs 450 rupees.'), 'prices.txt').expect(201);
    await t.api('post', `/knowledge-bases/${kb}/documents`, as(owner)).field('visibility', 'PRIVATE').attach('file', Buffer.from('Secret: green tea costs us 200 rupees.'), 'secret.txt').expect(201);
    for (const d of await t.prisma.knowledgeDocument.findMany({ where: { knowledgeBaseId: kb } })) await indexDocument(t.prisma, loadEnv(), { organizationId: owner.org, documentId: d.id, revision: d.revision, requestId: 'x' }, { number: 0, last: true });
    const before = await wallet(), from = newPhone();
    await say(from, 'How much is green tea?');
    const c = await thread(from);
    const [a] = await answers(c.id);
    expect(a).toMatchObject({ text: expect.stringContaining('*Thank you!* You asked: How much is green tea?'), status: 'SENT' });
    expect(a!.credits).toBeGreaterThan(1.1);
    expect(before - (await wallet())).toBeCloseTo(a!.credits * 1000, -1);
    const asked = fake.state.requests.at(-1)!;
    expect(asked.tools).toBeUndefined();
    const system = JSON.stringify(asked.messages[0]);
    expect(system).toContain('450 rupees');
    expect(system).not.toContain('200 rupees'); // a private document of the very person who connected the number
    expect(system).toContain('You sell tea.');
    expect(fake.state.meta.reads.at(-1)).toMatchObject({ typing_indicator: { type: 'text' } });
    expect(await detail(c.id)).toMatchObject({ handler: 'AI', unread: 0, needsPerson: false });
    expect(await t.prisma.usageRecord.count({ where: { organizationId: owner.org, module: 'whatsapp' } })).toBe(2); // the search and the answer
  });

  it('answers several quick messages once, and one that comes in meanwhile afterwards', async () => {
    const from = newPhone();
    await say(from, 'Hi'); await say(from, 'I want tea'); await say(from, 'for two');
    const c = await thread(from);
    await answers(c.id);
    await settle();
    expect(sentTo(from)).toHaveLength(1);
    expect(fake.state.requests.at(-1)!.messages.slice(1).map((m) => m.role)).toEqual(['user', 'user', 'user']);
    // The answer takes a second here; the next message arrives in between.
    fake.state.meta.slow = 1;
    await say(from, 'first question');
    await until(async () => (await t.prisma.whatsappMessage.count({ where: { conversationId: c.id, status: 'PENDING' } })) === 1);
    await say(from, 'second question');
    await until(async () => sentTo(from).length === 3, 12_000);
    expect(sentTo(from)[2]).toContain('second question');
    await settle();
    expect(sentTo(from)).toHaveLength(3);
  });

  it('passes to a person when asked, and stays silent while a person is on it', async () => {
    const from = newPhone();
    await say(from, 'I want a human [person]');
    const c = await thread(from);
    await answers(c.id);
    expect(sentTo(from)).toEqual(['I am passing you to a colleague, who will reply here.']);
    await until(async () => (await detail(c.id)).needsPerson);
    expect(await detail(c.id)).toMatchObject({ handler: 'PERSON' });
    await say(from, 'hello?');
    await settle();
    expect(sentTo(from)).toHaveLength(1);
    await t.api('post', '/whatsapp/messages', { ...inOrg(member), body: { conversationId: c.id, text: 'Hello, this is Member.' } }).expect(201);
    expect(await detail(c.id)).toMatchObject({ handler: 'PERSON', needsPerson: false, unread: 0, assignedTo: { id: member.userId } });
    await t.api('patch', `/whatsapp/conversations/${c.id}`, { ...as(owner), body: { handler: 'AI' } }).expect(204);
    await say(from, 'tea again');
    await until(async () => sentTo(from).length === 3);
  });

  it('sends nothing when a person takes over while it is still writing', async () => {
    const from = newPhone();
    await say(from, '[slow] tell me everything');
    const c = await thread(from);
    await until(async () => (await t.prisma.whatsappConversation.findUniqueOrThrow({ where: { id: c.id } })).busyUntil);
    await t.api('post', '/whatsapp/messages', { ...as(owner), body: { conversationId: c.id, text: 'I will do this one.' } }).expect(201);
    await until(async () => !(await t.prisma.whatsappConversation.findUniqueOrThrow({ where: { id: c.id } })).busyUntil, 45_000);
    expect(sentTo(from)).toEqual(['I will do this one.']);
  }, 60_000);

  it('hands over when the model fails, when credits run out, and at the daily limit', async () => {
    const run = async (text: string) => { const from = newPhone(); await say(from, text); const c = await thread(from); await until(async () => (await detail(c.id)).needsPerson); await settle(); return { sent: sentTo(from), c }; };
    const before = await wallet();
    expect((await run('[fail]')).sent).toEqual(['A colleague will answer.']);
    expect(before - (await wallet())).toBeLessThan(10); // at most the document search, and that is free too when nothing was answered
    expect(await wallet()).toBe(before);
    await t.prisma.creditWallet.updateMany({ where: { organizationId: owner.org }, data: { balance: 0n, planBalance: 0 } });
    expect((await run('hello')).sent).toEqual(['A colleague will answer.']);
    await t.prisma.creditWallet.updateMany({ data: { balance: 500_000n, planBalance: 0 } });
    await configure({ dailyCredits: 1 }).expect(204);
    expect((await run('hello')).sent).toEqual(['A colleague will answer.']);
    await configure().expect(204);
  });

  it('keeps opening hours, greets once, and does not repeat the away message', async () => {
    const closed = { useHours: true, hours: Array.from({ length: 7 }, () => null) };
    await configure({ ...closed, aiWhen: 'OPEN', away: 'We are closed.', welcome: 'Welcome!' }).expect(204);
    const from = newPhone();
    await say(from, 'hello');
    const c = await thread(from);
    await until(async () => sentTo(from).length === 2);
    await say(from, 'still there?');
    await settle();
    expect(sentTo(from)).toEqual(['Welcome!', 'We are closed.']);
    expect(await detail(c.id)).toMatchObject({ handler: 'AI', needsPerson: true });
    await configure({ ...closed, aiWhen: 'CLOSED' }).expect(204);
    await say(from, 'and now?');
    await answers(c.id);
    await configure().expect(204);
  });

  it('sends nothing automatic and rings no bell while a person is chatting', async () => {
    await configure({ useHours: true, hours: Array.from({ length: 7 }, () => null), away: 'We are closed.' }, null).expect(204);
    const from = newPhone(), bells = () => t.prisma.notification.count({ where: { userId: member.userId, type: 'whatsapp.needsPerson' } });
    await say(from, 'hello');
    const c = await thread(from);
    await until(async () => sentTo(from).length === 1);
    await t.api('post', '/whatsapp/messages', { ...as(owner), body: { conversationId: c.id, text: 'Still here, go on.' } }).expect(201);
    await t.prisma.whatsappConversation.update({ where: { id: c.id }, data: { awaySentAt: null } });
    const before = await bells();
    await say(from, 'great');
    await until(async () => (await detail(c.id)).needsPerson);
    await settle();
    expect(sentTo(from)).toEqual(['We are closed.', 'Still here, go on.']);
    expect(await bells()).toBe(before);
    await configure().expect(204);
  });

  it('refuses an agent that is not shared, and stops when the agent is made private', async () => {
    const secret = (await t.api('post', '/agents', { ...as(owner), body: { name: 'Mine', config: { instructions: 'x', modelId } } }).expect(201)).body.id;
    await configure({}, secret).expect(400);
    await t.api('patch', `/agents/${agentId}`, { ...as(owner), body: { visibility: 'PRIVATE' } }).expect((r) => { if (r.status >= 300) throw new Error(String(r.status)); });
    const from = newPhone();
    await say(from, 'hello');
    const c = await thread(from);
    await until(async () => (await detail(c.id)).needsPerson);
    expect(sentTo(from)).toEqual([]);
    await t.api('patch', `/agents/${agentId}`, { ...as(owner), body: { visibility: 'WORKSPACE' } });
  });

  it('picks up what a crash left behind, without answering twice', async () => {
    const from = newPhone();
    await say(from, 'first'); // creates the conversation
    const c = await thread(from);
    await answers(c.id);
    const row = await t.prisma.whatsappMessage.create({ data: { organizationId: owner.org, conversationId: c.id, direction: 'IN', author: 'CUSTOMER', kind: 'text', text: 'lost one', metaId: 'wamid.lost', status: 'RECEIVED' } });
    await t.prisma.$executeRaw`UPDATE whatsapp_messages SET created_at = now() - (CASE WHEN id = ${row.id}::uuid THEN interval '5 minutes' ELSE interval '10 minutes' END) WHERE conversation_id = ${c.id}::uuid`;
    await t.prisma.$executeRaw`UPDATE whatsapp_conversations SET answered_until = now() - interval '9 minutes' WHERE id = ${c.id}::uuid`;
    // An event that was stored while Redis was away
    const p = incoming({ from: newPhone(), text: 'stored only' });
    const event = await t.prisma.whatsappWebhookEvent.create({ data: { organizationId: owner.org, connectionId, hash: 'h1', payload: p, createdAt: new Date(Date.now() - 120_000) } });
    const service = t.app.get(IncomingService);
    expect(await service.sweep()).toMatchObject({ events: 1, waiting: 1 });
    await answers(c.id, 2);
    await until(async () => (await t.prisma.whatsappWebhookEvent.findUniqueOrThrow({ where: { id: event.id } })).processedAt);
    expect(await service.sweep()).toMatchObject({ waiting: 0 });
    await settle();
    expect(sentTo(from)).toHaveLength(2);
  });
});

describe('sending rules', () => {
  let c: WaConversationItem, from: string;
  beforeAll(async () => { await configure({}, null).expect(204); from = newPhone(); await say(from, 'hello'); c = await thread(from); });
  const send = (body: object, who = as(owner)) => t.api('post', '/whatsapp/messages', { ...who, body });
  const template = async (name: string) => (await t.prisma.whatsappTemplate.findFirstOrThrow({ where: { name } })).id;

  it('reports delivery in the right order, also when the reports are not', async () => {
    const sent = (await send({ conversationId: c.id, text: 'Yes?' }).expect(201)).body as WaMessageItem;
    const metaId = (await t.prisma.whatsappMessage.findUniqueOrThrow({ where: { id: sent.id } })).metaId;
    const status = async () => (await messages(c.id)).find((m) => m.id === sent.id)!;
    await post(statusReport(metaId, 'read')).expect(200);
    await until(async () => (await status()).status === 'READ');
    await post(statusReport(metaId, 'delivered', { pricing: { billable: false } })).expect(200);
    await settle();
    expect((await status()).status).toBe('READ');
    const second = (await send({ conversationId: c.id, text: 'Second' }).expect(201)).body as WaMessageItem;
    await post(statusReport((await t.prisma.whatsappMessage.findUniqueOrThrow({ where: { id: second.id } })).metaId, 'failed', { errors: [{ code: 131026, title: 'Message undeliverable' }] })).expect(200);
    await until(async () => (await messages(c.id)).find((m) => m.id === second.id)!.status === 'FAILED');
  });

  it('sends free text only within 24 hours, and then only templates to people who agreed', async () => {
    const ready = await template('order_ready');
    await t.prisma.whatsappConversation.update({ where: { id: c.id }, data: { lastCustomerAt: new Date(Date.now() - 25 * 3_600_000) } });
    expect((await detail(c.id)).windowEndsAt).toBeNull();
    expect((await send({ conversationId: c.id, text: 'late' }).expect(409)).body.error.code).toBe('WA_WINDOW_CLOSED');
    expect((await send({ conversationId: c.id, templateId: ready, params: ['Kumar', 'A-17'] }).expect(409)).body.error.code).toBe('WA_NO_OPT_IN');
    await t.api('patch', `/whatsapp/contacts/${c.contact.id}`, { ...as(owner), body: { optIn: true } }).expect(400); // must say how the person agreed
    await t.api('patch', `/whatsapp/contacts/${c.contact.id}`, { ...as(owner), body: { optIn: true, optInSource: 'Order form' } }).expect(204);
    await send({ conversationId: c.id, templateId: ready, params: ['Kumar'] }).expect(400);
    expect((await send({ conversationId: c.id, templateId: await template('new_year_offer'), params: [] }).expect(409)).body.error.code).toBe('WA_TEMPLATE_NOT_READY');
    const ok = (await send({ conversationId: c.id, templateId: ready, params: ['Kumar', 'A-17'] }).expect(201)).body as WaMessageItem;
    expect(ok.text).toContain('Hello Kumar, your order A-17 is ready');
    expect(fake.state.meta.sent.at(-1)!.template).toEqual({ name: 'order_ready', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Kumar' }, { type: 'text', text: 'A-17' }] }] });
  });

  it('respects STOP until the person writes START or agrees again', async () => {
    const ready = await template('order_ready');
    await say(from, 'நிறுத்து');
    await until(async () => sentTo(from).some((s) => s.includes('START')));
    expect((await detail(c.id)).contact.optedOutAt).not.toBeNull();
    expect((await send({ conversationId: c.id, templateId: ready, params: ['a', 'b'] }).expect(409)).body.error.code).toBe('WA_OPTED_OUT');
    await say(from, 'Start');
    await until(async () => !(await detail(c.id)).contact.optedOutAt);
    await send({ conversationId: c.id, templateId: ready, params: ['a', 'b'] }).expect(201);
  });

  it('shows why something was not sent, and marks a dead token once', async () => {
    const r = await send({ conversationId: c.id, text: '[undeliverable]' }).expect(409);
    expect(r.body.error).toMatchObject({ code: 'WA_REJECTED', details: [{ message: 'Message undeliverable.' }] });
    expect((await messages(c.id)).at(-1)).toMatchObject({ status: 'FAILED', errorCode: 131026 });
    fake.state.meta.expired = true;
    await send({ conversationId: c.id, text: 'x' }).expect(409);
    await send({ conversationId: c.id, text: 'y' }).expect(409);
    const list = async () => ((await t.api('get', '/whatsapp/connections', as(owner)).expect(200)).body as WaConnectionItem[])[0]!;
    expect((await list()).status).toBe('ERROR');
    expect(await t.prisma.notification.count({ where: { userId: owner.userId, type: 'whatsapp.disconnected' } })).toBe(1);
    fake.state.meta.expired = false;
    await t.api('post', `/whatsapp/connections/${connectionId}/refresh`, as(owner)).expect(204);
    expect((await list()).status).toBe('CONNECTED');
  });

  it('receives and sends files, and never opens a stranger’s file in the page', async () => {
    await post(incoming({ from, message: { type: 'image', image: { id: 'media-1', mime_type: 'image/png', caption: 'this one' } } })).expect(200);
    const got = await until(async () => (await messages(c.id)).find((m) => m.kind === 'image' && m.media));
    expect(got).toMatchObject({ text: 'this one', media: { type: 'image/png' } });
    expect((await fetch(got.media!.url)).headers.get('content-type')).toBe('image/png');
    await post(incoming({ from, message: { type: 'document', document: { id: 'media-evil', mime_type: 'text/html', filename: 'a.html' } } })).expect(200);
    const missing = await until(async () => (await messages(c.id)).find((m) => m.kind === 'document'));
    await settle();
    expect(missing).toMatchObject({ media: null, mediaMissing: true }); // the address was not Meta's, so the token stayed here
    await t.prisma.whatsappMessage.update({ where: { id: missing.id }, data: { mediaKey: 'x/y', mediaType: 'text/html' } });
    const html = (await messages(c.id)).find((m) => m.id === missing.id)!;
    expect(html.media!.type).toBe('file');
    expect(html.media!.url).toContain('response-content-disposition=attachment');
    await t.prisma.whatsappMessage.update({ where: { id: missing.id }, data: { mediaKey: null } });
    const file = (name: string, bytes: Buffer) => t.api('post', `/whatsapp/conversations/${c.id}/files`, as(owner)).field('caption', 'our menu').attach('file', bytes, name);
    await file('menu.png', picture(4, 60, 60)).expect(201);
    expect(fake.state.meta.sent.at(-1)).toMatchObject({ type: 'image', image: { id: 'up-1', caption: 'our menu' } });
    await file('menu.pdf', Buffer.from('%PDF-1.4 test')).expect(201);
    expect(fake.state.meta.sent.at(-1)).toMatchObject({ type: 'document', document: { filename: 'menu.pdf' } });
    await file('virus.exe', Buffer.from('MZ')).expect(415);
  });

  describe.skipIf(!existsSync(process.env.SPEECH_DIR!))('voice messages', () => {
    const voice = (phone: string, id = 'voice-1') => post(incoming({ from: phone, message: { type: 'audio', audio: { id, mime_type: 'audio/ogg; codecs=opus', voice: true } } })).expect(200);
    const asked = () => JSON.stringify(fake.state.requests.at(-1)!.messages.at(-1)!.content);
    const words = 'And so my fellow Americans. Ask not what your country can do for you. Ask what you can do for your country.';
    it('writes down what was said, shows it to the team, and lets the assistant answer', async () => {
      await configure().expect(204);
      const phone = newPhone();
      await voice(phone);
      const c_ = await thread(phone);
      const all = await until(async () => { const m = await messages(c_.id); return m.some((x) => x.author === 'AI' && x.status !== 'PENDING') && m; }, 15_000);
      expect(all.find((m) => m.kind === 'audio')).toMatchObject({ text: words, credits: 0, media: { type: 'audio/ogg' } });
      expect(asked()).toContain('some words may be wrong');
      expect(asked()).toContain(words);
      expect(await t.prisma.usageRecord.findFirst({ where: { organizationId: owner.org, provider: 'TINYASR' }, orderBy: { createdAt: 'desc' } })).toMatchObject({ module: 'whatsapp', status: 'COMPLETE', millicredits: 0n });
    });
    it('answers once when more is typed while it still listens', async () => {
      const phone = newPhone();
      await voice(phone); await voice(phone);
      await say(phone, 'and one more thing');
      const c_ = await thread(phone);
      await until(async () => (await messages(c_.id)).some((m) => m.author === 'AI' && m.status !== 'PENDING'), 20_000);
      await settle();
      const all = await messages(c_.id);
      expect(all.filter((m) => m.author === 'AI')).toHaveLength(1);
      expect(all.filter((m) => m.kind === 'audio').map((m) => m.text)).toEqual([words, words]);
      expect((await detail(c_.id))).toMatchObject({ handler: 'AI', needsPerson: false });
    });
    it('shows the words in the list when nobody has written since', async () => {
      await configure({}, null).expect(204);
      const phone = newPhone();
      await voice(phone);
      await until(async () => (await inbox(`q=${phone}`))[0]?.preview === words, 15_000);
      await configure().expect(204);
    });
    it('asks for text when it cannot read the recording', async () => {
      const phone = newPhone();
      await voice(phone, 'song-1');
      const c_ = await thread(phone);
      await answers(c_.id);
      expect((await messages(c_.id)).find((m) => m.kind === 'audio')).toMatchObject({ text: '' });
      expect(asked()).toContain('Ask them to write instead');
    });
    it('uses a model that costs credits only for the assistant, and counts it in its limit', async () => {
      await t.prisma.systemSetting.upsert({ where: { key: 'speech' }, create: { key: 'speech', value: { model: 'openai/gpt-4o-transcribe' } }, update: { value: { model: 'openai/gpt-4o-transcribe' } } });
      const heard = async () => { const phone = newPhone(); await voice(phone); const c_ = await thread(phone); await until(async () => (await detail(c_.id)).needsPerson || (await messages(c_.id)).some((m) => m.author === 'AI' && m.status !== 'PENDING')); await settle(); return (await messages(c_.id)).find((m) => m.kind === 'audio')!; };
      const paid = await heard();
      expect(paid.text).toBe('Remind me to call Kumar');
      expect(paid.credits).toBeGreaterThan(0);
      await configure({}, null).expect(204);
      expect(await heard()).toMatchObject({ text: '', credits: 0 });
      await configure({ dailyCredits: 1 }).expect(204);
      expect(await heard()).toMatchObject({ text: '', credits: 0 });
      await configure({}, null).expect(204);
      await t.prisma.systemSetting.deleteMany({ where: { key: 'speech' } });
    });
  });

  it('waits when Meta says slow down', async () => {
    fake.state.meta.slow = 1;
    await send({ conversationId: c.id, text: 'patient' }).expect(201);
    expect(sentTo(from).filter((s) => s === 'patient')).toHaveLength(1);
  });
});

describe('contacts, templates and figures', () => {
  it('keeps the customer list, and starts a conversation only with permission', async () => {
    const create = (body: object, who = as(owner)) => t.api('post', '/whatsapp/contacts', { ...who, body: { name: 'Ravi', ...body } });
    await create({ phone: '12' }).expect(400);
    await create({ phone: '077 555 0101', optIn: true }).expect(400);
    const { id } = (await create({ phone: '077 555 0101', tags: ['vip', 'vip'] }).expect(201)).body;
    expect((await create({ phone: '+94775550101' }).expect(409)).body.error.code).toBe('CONTACT_EXISTS');
    const list = (await t.api('get', '/whatsapp/contacts?q=0775550101', inOrg(member)).expect(200)).body as { items: WaContactItem[]; tags: string[] };
    expect(list.items).toMatchObject([{ id, phone: '94775550101', tags: ['vip'], conversationId: null }]);
    expect(list.tags).toContain('vip');
    const ready = (await t.prisma.whatsappTemplate.findFirstOrThrow({ where: { name: 'order_ready' } })).id;
    const start = () => t.api('post', '/whatsapp/messages', { ...as(owner), body: { contactId: id, numberId, templateId: ready, params: ['Ravi', '9'] } });
    expect((await start().expect(409)).body.error.code).toBe('WA_NO_OPT_IN');
    await t.api('patch', `/whatsapp/contacts/${id}`, { ...as(owner), body: { optIn: true, optInSource: 'Phone call' } }).expect(204);
    await start().expect(201);
    expect(fake.state.meta.sent.at(-1)).toMatchObject({ to: '94775550101', type: 'template' });
  });

  it('creates a template at Meta', async () => {
    const make = (body: object, who = as(owner)) => t.api('post', '/whatsapp/templates', { ...who, body: { connectionId, name: 'delivery_today', language: 'en', category: 'UTILITY', body: 'Dear {{1}}, we deliver today.', examples: ['Nila'], ...body } });
    await make({ examples: [] }).expect(400);
    await make({ body: 'Dear {{2}}, hello.' }).expect(400);
    await make({}, inOrg(member)).expect(403);
    await make({}).expect(204);
    expect(((await t.api('get', '/whatsapp/templates', as(owner)).expect(200)).body as WaTemplateItem[]).find((x) => x.name === 'delivery_today')).toMatchObject({ status: 'PENDING', sendable: false });
    expect((await make({}).expect(409)).body.error.code).toBe('WA_REJECTED');
    const row = await t.prisma.whatsappTemplate.findFirstOrThrow({ where: { name: 'delivery_today' } });
    await post({ object: 'whatsapp_business_account', entry: [{ id: META.waba, changes: [{ field: 'message_template_status_update', value: { event: 'APPROVED', message_template_id: row.metaId } }] }] }).expect(200);
    await until(async () => (await t.prisma.whatsappTemplate.findUniqueOrThrow({ where: { id: row.id } })).status === 'APPROVED');
  });

  it('adds up what happened', async () => {
    const a = (await t.api('get', '/whatsapp/analytics?days=7', inOrg(member)).expect(200)).body as WaAnalytics;
    const count = (where: object) => t.prisma.whatsappMessage.count({ where: { organizationId: owner.org, ...where } });
    expect(a).toMatchObject({ received: await count({ direction: 'IN' }), sentByAi: await count({ author: 'AI', status: { not: 'FAILED' } }), sentByPerson: await count({ author: 'PERSON', status: { not: 'FAILED' } }), failed: await count({ status: 'FAILED' }) });
    expect(a.days).toHaveLength(7);
    expect(a.days.at(-1)!.received).toBe(a.received);
    expect(a.answerSeconds).toBeGreaterThanOrEqual(0);
    expect(a.credits).toBeGreaterThan(5);
    await t.api('get', '/whatsapp/analytics?days=8', as(owner)).expect(400);
  });

  it('keeps workspaces apart, in the routes and in the database', async () => {
    const c = (await inbox())[0]!;
    for (const [m, path, body] of [['get', `conversations/${c.id}`], ['get', `conversations/${c.id}/messages`], ['patch', `conversations/${c.id}`, { isClosed: true }], ['post', `conversations/${c.id}/read`], ['post', 'messages', { conversationId: c.id, text: 'x' }], ['patch', `contacts/${c.contact.id}`, { name: 'x' }], ['delete', `contacts/${c.contact.id}`], ['patch', `numbers/${numberId}`, { agentId: null, settings: {} }], ['post', `numbers/${numberId}/register`, { pin: '123456' }], ['post', `connections/${connectionId}/refresh`], ['delete', `connections/${connectionId}`]] as const) {
      expect((await t.api(m, `/whatsapp/${path}`, { ...as(outsider), ...(body && { body }) })).status, path).toBe(404);
    }
    expect(await inbox('', as(outsider))).toEqual([]);
    await t.api('get', '/whatsapp/conversations', { cookie: outsider.cookie, org: owner.org }).expect(403);
    await t.api('get', '/whatsapp/conversations').expect(401);
    for (const table of ['whatsappConnection', 'whatsappPhoneNumber', 'whatsappContact', 'whatsappConversation', 'whatsappMessage', 'whatsappTemplate', 'whatsappWebhookEvent'] as const) {
      expect(await withTenant(t.prisma, outsider.org, (tx) => (tx[table] as unknown as { count: () => Promise<number> }).count()), table).toBe(0);
    }
  });

  it('assigns, closes and reopens', async () => {
    const from = newPhone();
    await say(from, 'hello');
    const c = await thread(from);
    const patch = (body: object) => t.api('patch', `/whatsapp/conversations/${c.id}`, { ...as(owner), body });
    await patch({ assignedToId: outsider.userId }).expect(400);
    await patch({ handler: 'AI' }).expect(400); // no assistant on this number
    await patch({ assignedToId: member.userId }).expect(204);
    expect(await t.prisma.notification.count({ where: { userId: member.userId, type: 'whatsapp.assigned' } })).toBe(1);
    expect((await inbox('view=mine', inOrg(member))).map((x) => x.id)).toContain(c.id);
    await patch({ isClosed: true }).expect(204);
    expect((await inbox()).map((x) => x.id)).not.toContain(c.id);
    await say(from, 'one more thing');
    await until(async () => (await inbox()).some((x) => x.id === c.id));
  });

  it('activates a number, removes a person completely, and disconnects', async () => {
    expect((await t.api('post', `/whatsapp/numbers/${numberId}/register`, { ...as(owner), body: { pin: '000000' } }).expect(409)).body.error.code).toBe('WA_REJECTED');
    await t.api('post', `/whatsapp/numbers/${numberId}/register`, { ...as(owner), body: { pin: '123456' } }).expect(204);
    const image = await t.prisma.whatsappMessage.findFirstOrThrow({ where: { organizationId: owner.org, mediaKey: { not: null } }, include: { conversation: true } });
    expect(fake.state.files.has(image.mediaKey!)).toBe(true);
    await t.api('delete', `/whatsapp/contacts/${image.conversation.contactId}`, inOrg(member)).expect(403);
    await t.api('delete', `/whatsapp/contacts/${image.conversation.contactId}`, as(owner)).expect(204);
    expect(await t.prisma.whatsappMessage.count({ where: { conversationId: image.conversationId } })).toBe(0);
    await sweepMedia({ prisma: t.prisma, env: loadEnv(), storage: Storage.from(loadEnv())!, queue: { add: async () => ({}) as never }, logger: { info() {}, warn() {}, error() {} } });
    expect(fake.state.files.has(image.mediaKey!)).toBe(false);

    const c = (await inbox())[0]!;
    await t.api('delete', `/whatsapp/connections/${connectionId}`, as(owner)).expect(204);
    expect(await t.prisma.whatsappConnection.findUniqueOrThrow({ where: { id: connectionId } })).toMatchObject({ status: 'DISCONNECTED', accessToken: null, appSecret: null });
    await post(incoming({ from: newPhone(), text: 'too late' })).expect(403);
    expect((await messages(c.id)).length).toBeGreaterThan(0);
    await t.api('post', '/whatsapp/messages', { ...as(owner), body: { conversationId: c.id, text: 'x' } }).expect(409);
    await connect().expect(201);
    await t.api('delete', `/whatsapp/connections/${connectionId}?history=delete`, as(owner)).expect(204);
    expect(await t.prisma.whatsappMessage.count({ where: { organizationId: owner.org } })).toBe(0);
  });
});

it('small rules', () => {
  const phone = (v: string) => waPhone.safeParse(v).data;
  expect([phone('077 123 4567'), phone('+94 77-123 4567'), phone('0094771234567'), phone('+1 (650) 555-1234'), phone('123')]).toEqual(['94771234567', '94771234567', '94771234567', '16505551234', undefined]);
  expect([optWord(' STOP. '), optWord('stop the music'), optWord('නවත්වන්න'), optWord('Start')]).toEqual(['STOP', null, 'STOP', 'START']);
  const s = waSettingsSchema.parse({ useHours: true });
  expect([isOpen(s, new Date('2026-12-28T03:29:00Z')), isOpen(s, new Date('2026-12-28T03:30:00Z')), isOpen(s, new Date('2026-12-28T11:30:00Z')), isOpen(s, new Date('2027-01-02T06:00:00Z')), isOpen({ ...s, useHours: false }, new Date('2027-01-02T06:00:00Z'))]).toEqual([false, true, false, false, true]); // 9:00 to 17:00 in Colombo, closed at weekends
  expect(startOfDay('Asia/Colombo', new Date('2026-12-28T20:00:00Z')).toISOString()).toBe('2026-12-28T18:30:00.000Z');
  expect(toWhatsApp('# Prices\n**Tea** is [here](https://shop.lk/tea)\n- one\n* two')).toBe('*Prices*\n*Tea* is here: https://shop.lk/tea\n• one\n• two');
  expect(waTemplateSchema.safeParse({ connectionId: crypto.randomUUID(), name: 'ab_c', language: 'ta', category: 'UTILITY', body: '{{1}} first', examples: ['x'] }).success).toBe(false);
  expect(ConnectionsService).toBeDefined();
  expect(newMetaState().templates).toHaveLength(3);
});
