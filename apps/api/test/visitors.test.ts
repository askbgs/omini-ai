import { resolveProvider, syncModels } from '@omniai/ai';
import type { AgentShareState, PublicAgent, VisitorChatItem, VisitorLine, VisitorReply } from '@omniai/shared';
import { aiConfig, loadEnv } from '@omniai/shared/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { startFakeOpenRouter } from '../../../tests/fake-openrouter.mjs';
import { startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>;
let fake: { state: { requests: { messages: { role: string; content: string | { text?: string }[] }[]; tools?: unknown }[] }; close: () => Promise<void> };
type User = Awaited<ReturnType<typeof t.signUp>>;
let owner: User, member: User, outsider: User, agentId: string, key: string, modelId: string;
const as = (u: User) => ({ cookie: u.cookie, org: u.org }), inOrg = (u: User) => ({ cookie: u.cookie, org: owner.org });
const save = (settings: object = {}, isOn = true, who = as(owner), id = agentId) => t.api('put', `/agents/${id}/share`, { ...who, body: { isOn, settings } });
const state = async (id = agentId) => (await t.api('get', `/agents/${id}/share`, as(owner)).expect(200)).body as AgentShareState;
const open = (k = key) => t.api('get', `/public/agents/${k}`);
const write = (text: string, token?: string, more: object = {}, k = key) => t.api('post', `/public/agents/${k}/messages`, { body: { text, token, ...more } });
const say = async (text: string, token?: string) => (await write(text, token).expect(200)).body as VisitorReply;
const chats = async (q = '') => (await t.api('get', `/agents/${agentId}/share/chats${q}`, as(owner)).expect(200)).body as VisitorChatItem[];
const bells = (type: string) => t.prisma.notification.count({ where: { userId: owner.userId, type } });
const lastSystem = () => JSON.stringify(fake.state.requests.at(-1)!.messages[0]);

beforeAll(async () => {
  fake = await startFakeOpenRouter(4556);
  process.env.OPENROUTER_API_KEY = 'sk-test-visitors';
  t = await startApp();
  await t.prisma.providerCredential.deleteMany();
  await syncModels(t.prisma, await resolveProvider(t.prisma, aiConfig(loadEnv())));
  modelId = (await t.prisma.aiModel.findFirstOrThrow({ where: { externalId: 'google/test-flash' } })).id;
  owner = await t.signUp('Vowner'); member = await t.join(owner, 'MEMBER', 'Vmember'); outsider = await t.signUp('Voutsider');
  agentId = (await t.api('post', '/agents', { ...as(owner), body: { name: 'Nila', visibility: 'PRIVATE', config: { instructions: 'You sell tea.', modelId, tools: ['calculator', 'memory'] } } }).expect(201)).body.id;
});
beforeEach(async () => { await t.prisma.creditWallet.updateMany({ data: { balance: 500_000n, planBalance: 0 } }); const keys = [...(await t.redis.keys('rl:*')), ...(await t.redis.keys('visitor:*'))]; if (keys.length) await t.redis.del(...keys); });
afterAll(async () => { delete process.env.OPENROUTER_API_KEY; await t.stop(); await fake.close(); });

describe('sharing an agent with the world', () => {
  it('needs the right to manage agents, and only works inside the own workspace', async () => {
    expect(await state()).toMatchObject({ share: null });
    await save({}, true, inOrg(member)).expect(403);
    await save({}, true, as(outsider)).expect(404);
    await t.api('get', `/agents/${agentId}/share/chats`, inOrg(member)).expect(403);
    await save({ color: 'red' }).expect(400);
    await save({ dailyCredits: 0 }).expect(400);
    await save({ domains: ['localhost'] }).expect(400);
  });

  it('gets one address for good, and shows visitors only what they need', async () => {
    await save({ greeting: 'Hello!', suggestions: ['Prices?'], domains: ['https://www.Shop.lk/about'] }).expect(204);
    const { share } = await state();
    key = share!.key;
    expect(share).toMatchObject({ isOn: true, url: `http://localhost:3000/a/${key}`, script: `http://localhost:3000/w/${key}.js`, settings: { domains: ['shop.lk'], dailyCredits: 300, askContact: true } });
    const agent = (await open().expect(200)).body as PublicAgent;
    expect(Object.keys(agent).sort()).toEqual(['askContact', 'avatar', 'business', 'color', 'description', 'domains', 'greeting', 'name', 'suggestions']);
    expect(JSON.stringify(agent)).not.toContain('sell tea');
    // The private agent is now open to colleagues as well.
    expect((await t.api('get', '/agents', inOrg(member))).body).toMatchObject([{ name: 'Nila', shared: true }]);
    await save({ greeting: 'Hi' }).expect(204);
    expect((await state()).share!.key).toBe(key);
  });

  it('answers a stranger without any tools, remembers the conversation, and the workspace pays', async () => {
    const before = await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: owner.org } });
    const first = await say('Do you have Dilmah?');
    expect(first).toMatchObject({ needsPerson: false, reply: { fromVisitor: false } });
    expect(first.reply!.text).toContain('Do you have Dilmah?');
    expect(fake.state.requests.at(-1)!.tools).toBeUndefined();
    expect(lastSystem()).toContain('You sell tea.');
    await say('And green tea?', first.token);
    expect(fake.state.requests.at(-1)!.messages).toHaveLength(4);
    const history = (await open(`${key}/messages`).set('x-visitor', first.token).expect(200)).body as VisitorLine[];
    expect(history.map((m) => m.fromVisitor)).toEqual([true, false, true, false]);
    const after = await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: owner.org } });
    expect(after.balance).toBeLessThan(before.balance);
    expect(after.reserved).toBe(0n);
    expect(await t.prisma.usageRecord.count({ where: { organizationId: owner.org, module: 'visitor', status: 'COMPLETE' } })).toBe(2);
    const [c] = await chats();
    expect(c).toMatchObject({ messages: 4, preview: 'And green tea?', needsPerson: false, name: null });
    expect(c!.credits).toBeGreaterThan(0);
    expect((await t.api('get', `/agents/${agentId}/share/chats/${c!.id}`, as(owner))).body.map((m: VisitorLine) => m.fromVisitor)).toEqual([true, false, true, false]);
    // Nobody else reads it: not with a wrong token, not from another workspace.
    expect((await t.api('get', `/public/agents/${key}/messages`)).body).toEqual([]);
    await t.api('get', `/agents/${agentId}/share/chats/${c!.id}`, as(outsider)).expect(404);
  });

  it('passes a visitor on to a person, with name and number', async () => {
    const r = await say('[person] I want to complain');
    expect(r.needsPerson).toBe(true);
    expect(r.reply!.text).not.toContain('[[');
    const contact = (body: object) => t.api('post', `/public/agents/${key}/contact`, { body: { token: r.token, name: 'Kumar', contact: '077 123 4567', ...body } });
    await contact({ contact: 'call me' }).expect(400);
    const was = await bells('agents.visitorContact');
    await contact({ note: 'After 5 pm' }).expect(200);
    await contact({ note: 'After 5 pm' }).expect(200); // pressed twice
    expect(await bells('agents.visitorContact')).toBe(was + 1);
    const [c] = await chats('?waiting=true');
    expect(c).toMatchObject({ name: 'Kumar', contact: '077 123 4567', note: 'After 5 pm', needsPerson: true });
    expect((await state()).waiting).toBe(1);
    await t.api('post', `/agents/${agentId}/share/chats/${c!.id}/done`, as(owner)).expect(204);
    expect(await chats('?waiting=true')).toEqual([]);
    await t.api('delete', `/agents/${agentId}/share/chats/${c!.id}`, as(owner)).expect(204);
    expect(await t.prisma.visitorMessage.count({ where: { chatId: c!.id } })).toBe(0);
  });

  it('stops at the daily limit and with an empty wallet, and says so once', async () => {
    await save({ dailyCredits: 10 }).expect(204);
    await t.prisma.visitorMessage.updateMany({ where: { fromVisitor: false }, data: { millicredits: 10_000n } });
    const asked = fake.state.requests.length;
    expect(await say('Hello?')).toMatchObject({ reply: null, needsPerson: true });
    await say('Hello again?');
    expect(fake.state.requests).toHaveLength(asked);
    expect(await bells('agents.visitorLimit')).toBe(1);
    await t.prisma.visitorMessage.updateMany({ data: { millicredits: 0n } });
    await t.prisma.creditWallet.updateMany({ where: { organizationId: owner.org }, data: { balance: 0n } });
    expect(await say('Hello?')).toMatchObject({ reply: null, needsPerson: true });
    expect(await bells('agents.visitorCredits')).toBe(1);
    await save().expect(204);
  });

  it('answers one message at a time, and nobody without end', async () => {
    const { token } = await say('First');
    const both = await Promise.all([write('Two', token), write('Three', token)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const chat = await t.prisma.visitorChat.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    await t.prisma.visitorMessage.createMany({ data: Array.from({ length: 30 }, () => ({ organizationId: owner.org, chatId: chat.id, fromVisitor: true, text: 'x' })) });
    expect((await write('More', token).expect(429)).body.error.code).toBe('VISITOR_LIMIT');
    await write('x'.repeat(1001)).expect(400);
    await write('hi', undefined, { source: '<script>' }).expect(400);
  });

  it('keeps chats of one agent apart from another', async () => {
    const other = (await t.api('post', '/agents', { ...as(owner), body: { name: 'Two', visibility: 'WORKSPACE', config: { instructions: 'Other', modelId } } }).expect(201)).body.id as string;
    await save({}, true, as(owner), other).expect(204);
    const { share } = await state(other), mine = await say('Secret question');
    const there = (await write('Hello', mine.token, {}, share!.key).expect(200)).body as VisitorReply;
    expect(there.token).not.toBe(mine.token);
    expect(JSON.stringify(fake.state.requests.at(-1)!.messages)).not.toContain('Secret question');
    await t.api('delete', `/agents/${other}`, as(owner)).expect(204);
    await open(share!.key).expect(404);
  });

  it('is gone at once when it is switched off, made private or its workspace is suspended', async () => {
    const closed = async () => { await open().expect(404); await write('hi').expect(404); await t.api('post', `/public/agents/${key}/contact`, { body: { name: 'K', contact: '0771234567' } }).expect(404); };
    await save({}, false).expect(204); await closed();
    await save().expect(204); await open().expect(200);
    await t.api('patch', `/agents/${agentId}`, { ...as(owner), body: { visibility: 'PRIVATE' } }).expect(204); await closed();
    expect((await state()).share!.isOn).toBe(false);
    await save().expect(204);
    await t.prisma.organization.update({ where: { id: owner.org }, data: { suspendedAt: new Date() } }); await closed();
    await t.prisma.organization.update({ where: { id: owner.org }, data: { suspendedAt: null } });
    await open('x'.repeat(16)).expect(404); await open('..%2F').expect(404);
    expect(await t.prisma.auditLog.count({ where: { organizationId: owner.org, action: 'agent.unshared' } })).toBe(1);
  });
});
