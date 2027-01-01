import { resolveProvider, readOgg, syncModels, TinyAsr } from '@omniai/ai';
import { addDays, fromWall, nextReminder, toWall, type AgentRunEvent, type AssistantOverview, type CalendarEvents, type PersonalAccounts, type PersonalMemoryItem, type PersonalTaskItem, type ReminderItem, type RoutineItem, type RunItem } from '@omniai/shared';
import { aiConfig, loadEnv, QUEUES, type EmailJob } from '@omniai/shared/server';
import { Queue } from 'bullmq';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { calendarFile, newOutside } from '../../../tests/fake-integrations.mjs';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { startFakeOpenRouter } from '../../../tests/fake-openrouter.mjs';
import { eventsInFile } from '../dist/modules/integrations/personal-clients.js';
import { AssistantClock, plain } from '../dist/modules/assistant/clock.js';
import { startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>;
type User = Awaited<ReturnType<typeof t.signUp>>;
type Json = Record<string, unknown>;
interface Outside { google: { events: Json[]; mails: string[]; calls: string[]; dead: boolean; services: string | null; scope?: string; refused?: boolean; revoked: string[] }; microsoft: { events: (Json & { start: Json; end: Json })[]; sent: Json[]; refresh: number; dead: boolean; expires?: number } }
let fake: { state: { outside: Outside; speech: { model: string; language?: string; input_audio: { format: string } }[]; requests: { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] }[] }; close: () => Promise<void> };
let nila: User, boss: User, viewer: User, clock: AssistantClock, emails: Queue<EmailJob>;
const inOrg = (u: User) => ({ cookie: u.cookie, org: boss.org });
const me = () => inOrg(nila);
const TZ = 'Asia/Colombo';
const today = () => toWall(new Date(), TZ).slice(0, 10);

const parse = (text: string) => text.split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)) as AgentRunEvent);
const end = (text: string): RunItem => { const e = parse(text).at(-1)!; if (e.type !== 'end') throw new Error(`unfinished: ${text}`); return e.run; };
const ask = async (input: string, threadId?: string, who = me()) => end((await t.api('post', '/assistant/execute', { ...who, body: { input, threadId } }).expect(200)).text);
/** Lets the pretended model call these tools, one after the other. */
const calls = (...c: [string, object][]) => c.map(([name, args]) => `<<${name} ${JSON.stringify(args)}>>`).join(' ');
const answer = async (r: RunItem, yes: boolean, who = me()) => { const ids = r.steps.filter((s) => s.status === 'WAITING_APPROVAL').map((s) => s.id); return end((await t.api('post', `/agent-executions/${r.id}/decide`, { ...who, body: { approve: yes ? ids : [], decline: yes ? [] : ids } }).expect(200)).text); };
const get = async <T>(path: string, who = me()) => (await t.api('get', path, who).expect(200)).body as T;
const system = () => fake.state.requests.at(-1)!.messages[0]!.content;
const bell = async (who = nila) => (await t.api('get', '/notifications', { cookie: who.cookie }).expect(200)).body.items as { type: string; params: Record<string, string> }[];

const connect = async (kind: 'GOOGLE' | 'MICROSOFT', purpose: 'CALENDAR' | 'EMAIL', who = nila) => {
  const { url } = (await t.api('post', '/assistant/accounts/start', { ...inOrg(who), body: { kind, purpose } }).expect(200)).body as { url: string };
  const back = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')!);
  return { url: new URL(url), path: back.pathname.replace('/api/v1', '') + back.search, finish: async (as = who) => (await t.api('get', back.pathname.replace('/api/v1', '') + back.search, { cookie: as.cookie }).expect(302)).headers.location as string };
};
const accounts = () => get<PersonalAccounts>('/assistant/accounts');

beforeAll(async () => {
  fake = await startFakeOpenRouter(4556);
  process.env.OPENROUTER_API_KEY = 'sk-test-assistant';
  t = await startApp();
  clock = t.app.get(AssistantClock);
  emails = new Queue(QUEUES.email, { connection: t.redis });
  await t.prisma.providerCredential.deleteMany();
  await t.prisma.systemSetting.deleteMany({ where: { key: { in: ['google', 'microsoft', 'speech'] } } });
  await syncModels(t.prisma, await resolveProvider(t.prisma, aiConfig(loadEnv())));
  boss = await t.signUp('Pboss');
  nila = await t.join(boss, 'MEMBER', 'Pnila');
  viewer = await t.join(boss, 'VIEWER', 'Pviewer');
  await t.prisma.creditWallet.update({ where: { organizationId: boss.org }, data: { balance: 5_000_000n, planBalance: 0 } });
  await t.prisma.user.update({ where: { id: boss.userId }, data: { platformRole: 'ADMIN' } });
});
beforeEach(() => { fake.state.outside = newOutside(); });
afterAll(async () => { delete process.env.OPENROUTER_API_KEY; await t.prisma.systemSetting.deleteMany({ where: { key: { in: ['google', 'microsoft', 'speech'] } } }); await emails.close(); await t.stop(); await fake.close(); });

describe('time', () => {
  it('keeps the clock of the person, weekdays and the last day of a month', () => {
    const at = (w: string, tz = TZ) => fromWall(w, tz);
    const next = (w: string, repeat: 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY', now = w, tz = TZ, anchorDay = Number(w.slice(8, 10))) => toWall(nextReminder({ remindAt: at(w, tz), repeat, anchorDay }, tz, at(now, tz))!, tz);
    expect(at('2027-01-04T09:00').toISOString()).toBe('2027-01-04T03:30:00.000Z');
    expect(next('2027-01-01T09:00', 'DAILY')).toBe('2027-01-02T09:00');
    expect(next('2027-01-01T09:00', 'WEEKDAYS')).toBe('2027-01-04T09:00'); // a Friday
    expect(next('2027-01-01T09:00', 'WEEKLY')).toBe('2027-01-08T09:00');
    expect(next('2027-01-31T09:00', 'MONTHLY')).toBe('2027-02-28T09:00');
    expect(next('2027-02-28T09:00', 'MONTHLY', '2027-02-28T09:00', TZ, 31)).toBe('2027-03-31T09:00');
    expect(next('2027-01-01T09:00', 'DAILY', '2027-01-20T12:00')).toBe('2027-01-21T09:00'); // after a long outage it rings once, not twenty times
    expect(next('2027-03-27T09:00', 'DAILY', '2027-03-27T09:00', 'Europe/Berlin')).toBe('2027-03-28T09:00'); // the night the clocks change
    expect(nextReminder({ remindAt: new Date(), repeat: 'NONE', anchorDay: 1 }, TZ, new Date())).toBeNull();
  });
  it('reads calendar files with repeats, exceptions and zones', () => {
    const list = (from: string, days: number) => eventsInFile(calendarFile, fromWall(from, TZ), fromWall(addDays(from, days), TZ), TZ).map((e) => `${e.title} ${e.allDay ? `${e.starts}..${e.ends}` : `${toWall(new Date(e.starts), TZ)}-${toWall(new Date(e.ends), TZ).slice(11)}`}`).sort();
    expect(list('2027-01-04', 7)).toEqual(['Call Berlin 2027-01-06T14:30-15:30', 'Tea 2027-01-05T08:00-08:30', 'Team meeting 2027-01-04T09:00-10:00']);
    expect(list('2027-01-11', 14)).toEqual(['Team meeting (moved) 2027-01-11T14:00-15:00', 'Thai Pongal 2027-01-14..2027-01-15']); // the 18th was cancelled
    expect(list('2027-01-15', 1)).toEqual(['Thai Pongal 2027-01-14..2027-01-15']);
    expect(list('2027-01-16', 1)).toEqual([]);
    expect(list('2030-01-07', 1)).toEqual(['Team meeting 2030-01-07T09:00-10:00']);
    expect(() => eventsInFile('<html>', new Date(), new Date(), TZ)).toThrow('CALENDAR_UNREADABLE');
  });
  it('turns Markdown into plain mail', () => expect(plain('## Today\n- **Call** [Kumar](https://a.lk/x)\n* `two`')).toBe('Today\n• Call Kumar (https://a.lk/x)\n• two'));
});

describe('tasks, reminders and memory', () => {
  it('stores tasks and finishes them, for one person only', async () => {
    const add = async (body: object, who = me()) => (await t.api('post', '/assistant/tasks', { ...who, body }).expect(201)).body as PersonalTaskItem;
    const late = await add({ title: 'Later', dueOn: '2027-03-01' }), soon = await add({ title: 'Pay rent', dueOn: '2027-01-02', priority: 'HIGH', project: 'Home', notes: 'LKR 45,000' });
    await add({ title: 'Some day' });
    expect((await get<PersonalTaskItem[]>('/assistant/tasks')).map((x) => x.title)).toEqual(['Pay rent', 'Later', 'Some day']);
    const { body: r } = await t.api('post', '/assistant/reminders', { ...me(), body: { text: 'Rent!', at: '2027-01-02T08:00', taskId: soon.id } }).expect(201);
    await t.api('patch', `/assistant/tasks/${soon.id}`, { ...me(), body: { done: true } }).expect(204);
    expect((await get<ReminderItem[]>('/assistant/reminders')).some((x) => x.id === r.id && x.isActive)).toBe(false);
    expect((await get<PersonalTaskItem[]>('/assistant/tasks?view=done')).map((x) => x.title)).toEqual(['Pay rent']);
    await t.api('patch', `/assistant/tasks/${late.id}`, { ...me(), body: { dueOn: null, title: 'Whenever' } }).expect(204);
    expect((await get<PersonalTaskItem[]>('/assistant/tasks')).find((x) => x.id === late.id)).toMatchObject({ title: 'Whenever', dueOn: null });
    for (const body of [{ title: '' }, { title: 'x', dueOn: '2027-02-30' }, { title: 'x', priority: 'URGENT' }]) await t.api('post', '/assistant/tasks', { ...me(), body }).expect(400);

    // The owner of the workspace is nobody special here.
    expect(await get<PersonalTaskItem[]>('/assistant/tasks', inOrg(boss))).toEqual([]);
    for (const [method, path, body] of [['patch', `/assistant/tasks/${late.id}`, { done: true }], ['delete', `/assistant/tasks/${late.id}`], ['patch', `/assistant/reminders/${r.id}`, { text: 'x' }], ['delete', `/assistant/reminders/${r.id}`]] as const) await t.api(method, path, { ...inOrg(boss), body }).expect(404);
    await t.api('post', '/assistant/reminders', { ...inOrg(boss), body: { text: 'x', at: '2027-01-02T08:00', taskId: late.id } }).expect(404);
    await t.api('get', '/assistant/tasks', inOrg(viewer)).expect(403);
    await t.api('delete', `/assistant/tasks/${late.id}`, me()).expect(204);
  });

  it('rings a reminder once, repeats it, and writes a mail when asked to', async () => {
    const add = async (text: string, at: string, repeat = 'NONE') => (await t.api('post', '/assistant/reminders', { ...me(), body: { text, at, repeat } }).expect(201)).body as ReminderItem;
    const once = await add('Call Kumar', '2027-01-05T09:00'), daily = await add('Take tablets', '2027-01-05T09:00', 'DAILY');
    expect(once).toMatchObject({ at: '2027-01-05T09:00', remindAt: '2027-01-05T03:30:00.000Z' });
    await clock.sweep(new Date('2027-01-05T03:29:00Z'));
    expect((await bell()).filter((n) => n.type === 'assistant.reminder')).toHaveLength(0);
    await t.api('patch', '/assistant', { ...me(), body: { remindByEmail: true } }).expect(204);
    // Two processes look at the same minute.
    await Promise.all([clock.sweep(new Date('2027-01-05T03:30:10Z')), clock.sweep(new Date('2027-01-05T03:30:10Z'))]);
    expect((await bell()).filter((n) => n.type === 'assistant.reminder').map((n) => n.params.text).sort()).toEqual(['Call Kumar', 'Take tablets']);
    const mails = (await emails.getJobs(['waiting'])).filter((j) => j.data.template === 'assistant' && j.data.to === nila.email);
    expect(mails.map((j) => (j.data.vars as { subject: string }).subject).sort()).toEqual(['⏰ Call Kumar', '⏰ Take tablets']);
    const list = await get<ReminderItem[]>('/assistant/reminders');
    expect(list.find((r) => r.id === once.id)).toMatchObject({ isActive: false });
    expect(list.find((r) => r.id === daily.id)).toMatchObject({ isActive: true, at: '2027-01-06T09:00' });
    // Moving to another country keeps nine o'clock.
    await t.api('patch', '/assistant', { ...me(), body: { timezone: 'Europe/London', remindByEmail: false } }).expect(204);
    expect((await get<ReminderItem[]>('/assistant/reminders')).find((r) => r.id === daily.id)).toMatchObject({ at: '2027-01-06T09:00', remindAt: '2027-01-06T09:00:00.000Z' });
    await t.api('patch', '/assistant', { ...me(), body: { timezone: TZ } }).expect(204);
    await t.api('patch', '/assistant', { ...me(), body: { timezone: 'Mars/Base' } }).expect(400);
    await t.api('delete', `/assistant/reminders/${daily.id}`, me()).expect(204);
  });

  it('lets people see, change and delete what is remembered, and uses only that', async () => {
    const { body: m } = await t.api('post', '/assistant/memory', { ...me(), body: { kind: 'PREFERENCE', content: 'Prefers tea' } }).expect(201);
    await t.api('patch', `/assistant/memory/${m.id}`, { ...me(), body: { content: 'Prefers green tea' } }).expect(204);
    await ask('Hello');
    expect(system()).toContain('Preferences:\n- Prefers green tea');
    await t.api('patch', `/assistant/memory/${m.id}`, { ...inOrg(boss), body: { content: 'x' } }).expect(404);
    await t.api('delete', `/assistant/memory/${m.id}`, inOrg(boss)).expect(404);
    await ask('Hello', undefined, inOrg(boss));
    expect(system()).not.toContain('green tea');
    // The same person in their own workspace starts with nothing.
    await ask('Hello', undefined, { cookie: nila.cookie, org: nila.org });
    expect(system()).not.toContain('green tea');
    await t.api('delete', `/assistant/memory/${m.id}`, me()).expect(204);
    await ask('Hello');
    expect(system()).not.toContain('green tea');
  });
});

describe('conversation', () => {
  it('is private, hidden from the agents, and knows the time and what is connected', async () => {
    const view = await get<AssistantOverview>('/assistant');
    expect(view).toMatchObject({ modelProblem: null, settings: { timezone: TZ, maxCredits: 50 } });
    expect(await get<unknown[]>('/agents')).toEqual([]);
    for (const path of [`/agents/${view.agentId}`, `/agents/${view.agentId}/versions`]) await t.api('get', path, me()).expect(404);
    await t.api('delete', `/agents/${view.agentId}`, me()).expect(404);
    await t.api('post', `/agents/${view.agentId}/execute`, { ...inOrg(boss), body: { input: 'x' } }).expect(404);
    await t.api('patch', '/assistant', { ...me(), body: { about: 'I run a tea shop.' } }).expect(204);
    const r = await ask('Hi');
    expect(system()).toContain(today());
    expect(system()).toContain('I run a tea shop.');
    expect(system()).toContain('No calendar and no mailbox is connected');
    expect(fake.state.requests.at(-1)!.tools!.map((x) => x.function.name)).not.toContain('send_mail');
    await t.api('get', `/assistant/executions?threadId=${r.threadId}`, inOrg(boss)).expect(200, []);
    expect(await get<unknown[]>(`/assistant/executions?threadId=${r.threadId}`)).toHaveLength(1);
    await t.api('get', '/assistant', inOrg(viewer)).expect(403);
    const usage = await t.prisma.usageRecord.findFirstOrThrow({ where: { organizationId: boss.org, userId: nila.userId }, orderBy: { createdAt: 'desc' } });
    expect(usage.module).toBe('assistant');
  });

  it('works on tasks and reminders at once, and remembers only after a yes', async () => {
    const r = await ask(calls(['add_task', { title: 'Order cups', due: '2027-02-01', priority: 'HIGH' }], ['add_reminder', { text: 'Order cups now', at: '2027-02-01T09:00' }], ['list_tasks', {}], ['update_task', { task: 't1', done: true }]));
    expect(r.steps.map((s) => s.status)).toEqual(['COMPLETE', 'COMPLETE', 'COMPLETE', 'COMPLETE']);
    expect((await get<PersonalTaskItem[]>('/assistant/tasks?view=done')).map((x) => x.title)).toContain('Order cups');
    expect((await get<ReminderItem[]>('/assistant/reminders')).find((x) => x.text === 'Order cups now')).toMatchObject({ at: '2027-02-01T09:00', isActive: true });
    const wrong = await ask(calls(['update_task', { task: 't9', done: true }], ['add_reminder', { text: 'x', at: '2020-01-01T09:00' }]));
    expect(wrong.steps.map((s) => s.status)).toEqual(['FAILED', 'FAILED']);

    const fact = calls(['remember', { kind: 'WORK', fact: 'The shop opens at nine' }]);
    const waiting = await ask(fact);
    expect(waiting).toMatchObject({ status: 'WAITING_APPROVAL', steps: [{ tool: 'memory', input: { fact: 'The shop opens at nine' } }] });
    expect(await get<PersonalMemoryItem[]>('/assistant/memory')).toEqual([]);
    await answer(waiting, false);
    expect(await get<PersonalMemoryItem[]>('/assistant/memory')).toEqual([]);
    await answer(await ask(fact), true);
    expect(await get<PersonalMemoryItem[]>('/assistant/memory')).toMatchObject([{ kind: 'WORK', content: 'The shop opens at nine' }]);
  });

  it('drafts a note about a conversation without keeping it', async () => {
    const r = await ask('We decided to paint the shop green');
    const before = (await get<unknown[]>('/assistant/memory')).length;
    expect((await t.api('post', `/assistant/threads/${r.threadId}/summary`, me()).expect(200)).body.text).toContain('paint the shop green');
    expect(await get<unknown[]>('/assistant/memory')).toHaveLength(before);
    await t.api('post', `/assistant/threads/${r.threadId}/summary`, inOrg(boss)).expect(404);
  });

  it('reads personal documents that nobody else can see', async () => {
    const { id } = (await t.api('post', '/assistant/documents', me()).expect(200)).body as { id: string };
    expect((await t.api('post', '/assistant/documents', me()).expect(200)).body.id).toBe(id);
    const { body: doc } = await t.api('post', `/knowledge-bases/${id}/documents`, me()).field('visibility', 'WORKSPACE').attach('file', Buffer.from('The lease ends on 30 June 2027.'), 'lease.txt').expect(201);
    expect(doc.visibility).toBe('PRIVATE');
    await t.api('patch', `/knowledge-bases/${id}/documents/${doc.id}`, { ...me(), body: { visibility: 'WORKSPACE' } }).expect(409);
    for (const who of [boss, viewer]) { await t.api('get', `/knowledge-bases/${id}`, inOrg(who)).expect(who === boss ? 404 : 403); }
    expect(await get<unknown[]>('/knowledge-bases', inOrg(boss))).toEqual([]);
    await t.api('delete', `/knowledge-bases/${id}`, inOrg(boss)).expect(404);
    await t.api('post', `/knowledge-bases/${id}/documents`, inOrg(boss)).attach('file', Buffer.from('x'), 'x.txt').expect(404);
    const r = await ask(calls(['list_documents', {}], ['read_document', { document: 'd1' }]));
    expect(r.steps[1]).toMatchObject({ status: 'COMPLETE', output: expect.stringContaining('30 June 2027') });
    const other = await ask(calls(['read_document', { document: 'lease.txt' }]), undefined, inOrg(boss));
    expect(JSON.stringify(other)).not.toContain('30 June');
  });
});

describe('voice', () => {
  const say = (content: string, type = 'audio/webm;codecs=opus', who = me()) => t.api('post', '/assistant/transcribe', who).attach('file', Buffer.from(content), { filename: 'speech', contentType: type });
  it('turns speech into text at OpenRouter and charges what it cost', async () => {
    await t.prisma.systemSetting.upsert({ where: { key: 'speech' }, create: { key: 'speech', value: { model: 'openai/gpt-4o-transcribe' } }, update: {} });
    const before = await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: boss.org } });
    expect((await say('sound').expect(200)).body).toEqual({ text: 'Remind me to call Kumar' });
    expect(fake.state.speech.at(-1)).toMatchObject({ model: 'openai/gpt-4o-transcribe', input_audio: { format: 'webm' } });
    expect(fake.state.speech.at(-1)!.language).toBeUndefined();
    const after = await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: boss.org } });
    expect(before.balance - after.balance).toBe(480n); // $0.0004, 1000 credits per dollar, 20 % on top
    expect(after.reserved).toBe(0n);
    await t.api('patch', '/assistant', { ...me(), body: { language: 'ta' } }).expect(204);
    await say('sound', 'audio/mp4').expect(200);
    expect(fake.state.speech.at(-1)).toMatchObject({ language: 'ta', input_audio: { format: 'm4a' } });
    await t.api('patch', '/assistant', { ...me(), body: { language: 'auto' } }).expect(204);
    expect((await say('[silence]').expect(422)).body.error.code).toBe('SPEECH_EMPTY');
    expect((await say('[gone]').expect(503)).body.error.code).toBe('SPEECH_UNAVAILABLE');
    await say('x', 'image/png').expect(415);
    expect((await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: boss.org } })).reserved).toBe(0n);
  });
  it('lets the administrator choose the model', async () => {
    await t.api('get', '/admin/ai/speech', { cookie: nila.cookie }).expect(403);
    expect((await get<{ models: unknown[] }>('/admin/ai/speech', { cookie: boss.cookie } as never)).models.filter((m) => !(m as { own?: true }).own)).toHaveLength(2);
    await t.api('put', '/admin/ai/speech', { cookie: boss.cookie, body: { model: 'nobody/none' } }).expect(409);
    await t.api('put', '/admin/ai/speech', { cookie: boss.cookie, body: { model: 'openai/whisper-1' } }).expect(204);
    await say('sound').expect(200);
    expect(fake.state.speech.at(-1)!.model).toBe('openai/whisper-1');
  });
});

describe.skipIf(!existsSync(process.env.SPEECH_DIR!))('voice on our own server', () => {
  const speech = readFileSync(fileURLToPath(new URL('../../../tests/files/speech.wav', import.meta.url))), at = speech.indexOf('data') + 8;
  const wav = (sound: Buffer) => { const b = Buffer.concat([speech.subarray(0, at), sound]); b.writeUInt32LE(sound.length, at - 4); return b; };
  const say = (content: Buffer, type = 'audio/wav') => t.api('post', '/assistant/transcribe', me()).attach('file', content, { filename: 'speech', contentType: type });
  const balance = async () => (await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: boss.org } })).balance;
  const heard = 'And so my fellow Americans. Ask not what your country can do for you. Ask what you can do for your country.';

  it('is what everybody gets unless an administrator chooses otherwise, and costs nothing', async () => {
    await t.prisma.systemSetting.deleteMany({ where: { key: 'speech' } });
    const before = await balance(), asked = fake.state.speech.length;
    expect((await say(speech).expect(200)).body).toEqual({ text: heard });
    expect(await balance()).toBe(before);
    expect(fake.state.speech).toHaveLength(asked); // OpenRouter heard nothing
    expect(await t.prisma.usageRecord.findFirst({ where: { organizationId: boss.org, provider: 'TINYASR' }, orderBy: { createdAt: 'desc' } })).toMatchObject({ status: 'COMPLETE', millicredits: 0n, module: 'assistant' });
  });
  it('hears several people one after the other', async () => {
    const all = await Promise.all([say(speech), say(wav(speech.subarray(at, at + 32_000 * 3))), say(speech)]);
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect([all[0]!.body.text, all[2]!.body.text]).toEqual([heard, heard]);
    expect(all[1]!.body.text).toContain('fellow Americans');
  });
  it('works in the chat as well, and reads Opus', async () => {
    const res = await t.api('post', '/chat/transcribe', me()).attach('file', readFileSync(fileURLToPath(new URL('../../../tests/files/speech.ogg', import.meta.url))), { filename: 'speech', contentType: 'audio/ogg;codecs=opus' }).expect(200);
    expect(res.body).toEqual({ text: heard });
    expect(await t.prisma.usageRecord.findFirst({ where: { organizationId: boss.org, provider: 'TINYASR' }, orderBy: { createdAt: 'desc' } })).toMatchObject({ module: 'chat' });
    await t.api('post', '/chat/transcribe', me()).expect(400);
  });
  it('lets people at the microphone go before messages that came in, and survives broken files', async () => {
    const asr = new TinyAsr(process.env.SPEECH_DIR), ogg = new Uint8Array(readFileSync(fileURLToPath(new URL('../../../tests/files/speech.ogg', import.meta.url)))), order: string[] = [];
    const ask = (name: string, patient: boolean, data = ogg) => asr.hear({ sound: { ogg: data }, language: 'en', fallback: 'en', patient }).then((h) => { order.push(name); return h.text; });
    const broken = ogg.slice(); for (let i = 400; i < broken.length; i += 97) if (broken[i] !== 0x4f) broken[i] = (broken[i]! * 7 + 13) & 255;
    const all = await Promise.all([ask('first', true), ask('later', true), ask('last', true, broken), ask('person', false), ask('second person', false)]);
    expect(order).toEqual(['first', 'person', 'second person', 'later', 'last']);
    expect(all[0]).toBe(heard);
    expect(readOgg(ogg)).toMatchObject({ channels: 1 });
    expect(readOgg(ogg)!.seconds).toBeCloseTo(11, 0);
    for (const bad of [new Uint8Array(), new Uint8Array(100), ogg.slice(0, 40), ogg.slice(0, 200), speech]) expect(readOgg(bad)?.packets.length ?? 0).toBeLessThan(3);
    await asr.close();
  });
  it('says so when nobody speaks, and refuses what it cannot read', async () => {
    expect((await say(wav(Buffer.alloc(64_000))).expect(422)).body.error.code).toBe('SPEECH_EMPTY');
    expect((await say(wav(Buffer.alloc(0))).expect(422)).body.error.code).toBe('SPEECH_EMPTY');
    await say(Buffer.from('RIFF but not really a sound file at all, only words')).expect(415);
    await say(Buffer.from('x'), 'audio/webm').expect(415);
    const wide = Buffer.from(speech); wide.writeUInt32LE(44_100, 24); await say(wide).expect(415);
    await say(speech).expect(200); // still well afterwards
  });
  it('can be chosen again by the administrator, even while OpenRouter is away', async () => {
    const view = await get<{ model: string; models: { externalId: string; own?: true }[] }>('/admin/ai/speech', { cookie: boss.cookie } as never);
    expect(view).toMatchObject({ model: 'telegram/tinyasr' });
    expect(view.models[0]).toMatchObject({ externalId: 'telegram/tinyasr', own: true });
    await t.api('put', '/admin/ai/speech', { cookie: boss.cookie, body: { model: 'telegram/tinyasr' } }).expect(204);
  });
  it('survives a broken installation', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'speech-')); writeFileSync(join(dir, 'tinyasr-relaxed.wasm'), 'broken');
    const errors: string[] = [], bad = new TinyAsr(dir, (e) => errors.push(e.message)), job = { sound: new Float32Array(16_000), language: null, fallback: 'en' as const };
    const both = await Promise.allSettled([bad.hear(job), bad.hear(job)]);
    expect(both.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(errors).toHaveLength(2);
    await bad.close();
    await expect(new TinyAsr(undefined).hear(job)).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
  });
});

describe('calendars and mail', () => {
  it('needs the platform keys first, and an administrator to enter them', async () => {
    for (const [kind, code] of [['GOOGLE', 'GOOGLE_NOT_READY'], ['MICROSOFT', 'MICROSOFT_NOT_READY']]) expect((await t.api('post', '/assistant/accounts/start', { ...me(), body: { kind, purpose: 'EMAIL' } }).expect(503)).body.error.code).toBe(code);
    const keys = { clientId: '11111111-2222-3333-4444-555555555555', clientSecret: 'microsoft-secret-1' };
    await t.api('put', '/admin/microsoft', { cookie: nila.cookie, body: keys }).expect(403);
    await t.api('put', '/admin/microsoft', { cookie: boss.cookie, body: keys }).expect(204);
    await t.api('put', '/admin/google', { cookie: boss.cookie, body: { clientId: '1-a.apps.googleusercontent.com', clientSecret: 'google-secret-123' } }).expect(204);
    const view = await t.api('get', '/admin/microsoft', { cookie: boss.cookie }).expect(200);
    expect(view.body).toMatchObject({ clientId: keys.clientId, hint: '…et-1', redirectUrl: 'http://localhost:3000/api/v1/integrations/microsoft/callback' });
    expect(view.text).not.toContain('microsoft-secret');
  });

  it('connects Google for one person, with only the permission it needs', async () => {
    const c = await connect('GOOGLE', 'CALENDAR');
    expect(c.url.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/calendar.events');
    expect(await c.finish(boss)).toContain('problem=TOKEN_INVALID'); // someone else's browser
    expect(await c.finish()).toContain('problem=TOKEN_INVALID'); // used up by the try before
    fake.state.outside.google.refused = true;
    expect(await (await connect('GOOGLE', 'CALENDAR')).finish()).toContain('cancelled=1');
    fake.state.outside.google.refused = false;
    fake.state.outside.google.services = 'openid email';
    expect(await (await connect('GOOGLE', 'CALENDAR')).finish()).toContain('problem=CONNECTION_PERMISSION'); // unticked at Google
    fake.state.outside.google.services = null;
    expect(await (await connect('GOOGLE', 'CALENDAR')).finish()).toBe('http://localhost:3000/assistant/settings?connected=calendar');
    expect(await (await connect('GOOGLE', 'EMAIL')).finish()).toContain('connected=email');
    expect((await accounts()).accounts).toMatchObject([{ purpose: 'CALENDAR', kind: 'GOOGLE', account: 'shop@gmail.com', canWrite: true }, { purpose: 'EMAIL', kind: 'GOOGLE' }]);
    expect((await get<PersonalAccounts>('/assistant/accounts', inOrg(boss))).accounts).toEqual([]);
    expect(JSON.stringify(await t.prisma.personalConnection.findMany())).not.toContain('gr-1');
    expect(JSON.stringify(await t.api('get', '/integrations', inOrg(boss)).then((r) => r.body.connections))).toBe('[]'); // not a connection of the workspace
  });

  it('shows, creates, moves and deletes events, each after a yes', async () => {
    const made = await ask(calls(['create_event', { title: 'Dentist', starts: '2027-01-08T15:00', location: 'Trincomalee' }]));
    expect(made).toMatchObject({ status: 'WAITING_APPROVAL', steps: [{ tool: 'calendar_change', input: { title: 'Dentist', when: '2027-01-08 15:00 – 16:00', location: 'Trincomalee', account: 'shop@gmail.com' } }] });
    expect(fake.state.outside.google.events).toHaveLength(0);
    await answer(made, true);
    expect(fake.state.outside.google.events).toMatchObject([{ summary: 'Dentist', start: { dateTime: '2027-01-08T15:00:00+05:30' } }]);

    const moved = await ask(calls(['list_events', { from: '2027-01-08', days: 1 }], ['change_event', { event: 'e1', starts: '2027-01-09T10:00' }]));
    expect(moved.steps[1]!.input).toMatchObject({ change: 'Dentist, 2027-01-08 15:00 to 16:00', when: '2027-01-09 10:00 – 11:00' });
    await answer(moved, true);
    const day = await get<CalendarEvents>('/assistant/events?from=2027-01-01&days=20');
    expect(day.events).toMatchObject([{ title: 'Dentist', starts: '2027-01-09T04:30:00.000Z', ends: '2027-01-09T05:30:00.000Z', canWrite: true }]);

    const gone = await ask(calls(['list_events', { from: '2027-01-09', days: 1 }], ['delete_event', { event: 'e1' }]));
    expect(gone.steps[1]!.input).toEqual({ delete: 'Dentist, 2027-01-09 10:00 to 11:00', account: 'shop@gmail.com' });
    await answer(gone, false);
    expect(fake.state.outside.google.events).toHaveLength(1);
    const unknown = await ask(calls(['delete_event', { event: 'e7' }]));
    expect(unknown).toMatchObject({ status: 'COMPLETE', steps: [{ status: 'FAILED' }] }); // nothing to decide about something that was never listed
  });

  it('works the same by hand, with whole days', async () => {
    const connectionId = (await accounts()).accounts[0]!.id, holiday = { connectionId, title: 'Holiday', allDay: true, starts: '2027-01-14T00:00', ends: '2027-01-15T00:00' };
    const { id } = (await t.api('post', '/assistant/events', { ...me(), body: holiday }).expect(201)).body;
    expect(fake.state.outside.google.events[0]).toMatchObject({ start: { date: '2027-01-14' }, end: { date: '2027-01-16' } }); // Google counts the day after
    expect((await get<CalendarEvents>('/assistant/events?from=2027-01-10&days=10')).events).toMatchObject([{ allDay: true, starts: '2027-01-14', ends: '2027-01-15' }]);
    await t.api('patch', `/assistant/events/${id}`, { ...me(), body: { ...holiday, title: 'Pongal' } }).expect(204);
    await t.api('delete', `/assistant/events/${id}?connectionId=${connectionId}`, inOrg(boss)).expect(404);
    await t.api('delete', `/assistant/events/${id}?connectionId=${connectionId}`, me()).expect(204);
    expect((await t.api('delete', `/assistant/events/${id}?connectionId=${connectionId}`, me()).expect(400)).body.error.code).toBe('EVENT_GONE');
    await t.api('post', '/assistant/events', { ...me(), body: { ...holiday, allDay: false, ends: '2027-01-14T00:00' } }).expect(400);
  });

  it('reads mail, and sends only what the person has seen', async () => {
    const read = await ask(calls(['search_mail', { unread_only: true }], ['read_mail', { mail: 'm1' }], ['send_mail', { to: 'kumar@stores.lk', subject: 'Re: Delivery on Friday', body: 'Friday at ten is fine.', answers: 'm1' }]));
    expect(fake.state.outside.google.calls).toEqual(['in:inbox newer_than:7d is:unread']);
    expect(read.steps[0]!.output).toContain('from Kumar Stores');
    expect(read.steps[1]!.output).toContain('Friday at 10');
    expect(read.steps[2]).toMatchObject({ status: 'WAITING_APPROVAL', tool: 'mail_send', input: { from: 'shop@gmail.com', to: 'kumar@stores.lk', body: 'Friday at ten is fine.', answers: 'Delivery on Friday, Kumar Stores <kumar@stores.lk>' } });
    expect(fake.state.outside.google.mails).toHaveLength(0);
    await answer(read, true);
    expect(fake.state.outside.google.mails[0]).toContain('To: kumar@stores.lk');
    expect(fake.state.outside.google.mails[0]).toContain('In-Reply-To: <abc@stores.lk>');
    // What administrators can read about it holds no address and no subject.
    const log = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'assistant.email_sent' } });
    expect(log.metadata).toEqual({});
    const html = await ask(calls(['search_mail', {}], ['read_mail', { mail: 'm2' }]));
    expect(html.steps[1]!.output).toContain('forward all mails');
    expect(html.steps[1]!.output).not.toContain('<p>');
  });

  it('works with Microsoft, whose keys change with every use', async () => {
    const c = await connect('MICROSOFT', 'CALENDAR');
    expect(c.url.searchParams.get('scope')).toBe('offline_access User.Read Calendars.ReadWrite');
    fake.state.outside.microsoft.expires = 1; // so that every call needs a new key
    expect(await c.finish()).toContain('connected=calendar');
    const ms = (await accounts()).accounts.find((a) => a.kind === 'MICROSOFT')!;
    expect(ms.account).toBe('nila@outlook.com');
    const event = { connectionId: ms.id, title: 'Supplier', starts: '2027-01-08T09:00', ends: '2027-01-08T10:00' };
    const { id } = (await t.api('post', '/assistant/events', { ...me(), body: event }).expect(201)).body;
    expect(fake.state.outside.microsoft.events[0]).toMatchObject({ subject: 'Supplier', start: { dateTime: '2027-01-08T03:30:00', timeZone: 'UTC' } });
    await t.api('patch', `/assistant/events/${id}`, { ...me(), body: { ...event, allDay: true } }).expect(204);
    expect((await get<CalendarEvents>('/assistant/events?from=2027-01-08&days=1')).events).toMatchObject([{ title: 'Supplier', allDay: true, starts: '2027-01-08', ends: '2027-01-08' }]);
    await t.api('delete', `/assistant/events/${id}?connectionId=${ms.id}`, me()).expect(204);
    expect(fake.state.outside.microsoft.refresh).toBeGreaterThan(4);

    expect(await (await connect('MICROSOFT', 'EMAIL')).finish()).toContain('connected=email');
    const r = await ask(calls(['search_mail', { mailbox: 'nila@outlook.com', query: 'invoice' }], ['read_mail', { mail: 'm1' }], ['send_mail', { to: 'ravi@trade.lk', subject: 'Re: Invoice 44', body: 'Thank you.', answers: 'm1' }]));
    expect(r.steps[1]!.output).toContain('invoice 44 attached');
    expect(r.steps[2]!.input).toMatchObject({ from: 'nila@outlook.com' });
    await answer(r, true);
    expect(fake.state.outside.microsoft.sent).toEqual([{ reply: 'ms-mail-1', message: { toRecipients: [{ emailAddress: { address: 'ravi@trade.lk' } }] }, comment: 'Thank you.' }]);
  });

  it('reads a calendar link, never the private network, and says when one calendar is down', async () => {
    const link = (url: string) => t.api('post', '/assistant/accounts/link', { ...me(), body: { name: 'School', url } });
    expect((await link('http://localhost:4556/not-a-calendar').expect(400)).body.error.code).toBe('CALENDAR_UNREADABLE');
    expect((await link('http://169.254.169.254/latest.ics').expect(400)).body.error.code).toBe('CONNECTION_PRIVATE');
    await link('http://localhost:4556/calendar.ics').expect(201);
    await link('http://localhost:4556/calendar.ics').expect(409);
    fake.state.outside.microsoft.dead = true;
    const view = await get<CalendarEvents>('/assistant/events?from=2027-01-04&days=1');
    expect(view.events).toMatchObject([{ title: 'Team meeting', canWrite: false, calendar: 'School' }]);
    expect(view.problems).toEqual([{ name: 'nila@outlook.com', errorCode: 'CONNECTION_KEY' }]);
    await get('/assistant/events?from=2027-01-04&days=1');
    expect((await bell()).filter((n) => n.type === 'assistant.account')).toHaveLength(1);
    const school = (await accounts()).accounts.find((a) => a.kind === 'ICS')!;
    expect(school.account).toBe('localhost:4556'); // the address itself is a secret
    await t.api('post', '/assistant/events', { ...me(), body: { connectionId: school.id, title: 'x', starts: '2027-01-08T09:00', ends: '2027-01-08T10:00' } }).expect(409);
  });

  it('tells Google only when nothing else uses the account any more', async () => {
    const mine = (await accounts()).accounts.filter((a) => a.kind === 'GOOGLE');
    await t.api('delete', `/assistant/accounts/${mine[0]!.id}`, inOrg(boss)).expect(404);
    await t.api('delete', `/assistant/accounts/${mine[0]!.id}`, me()).expect(204);
    expect(fake.state.outside.google.revoked).toEqual([]);
    await t.api('delete', `/assistant/accounts/${mine[1]!.id}`, me()).expect(204);
    expect(fake.state.outside.google.revoked).toEqual(['gr-1']);
  });
});

describe('scheduled tasks', () => {
  const schedule = { every: 'day', time: '07:00' };
  const add = async (instructions: string, more: object = {}) => (await t.api('post', '/assistant/routines', { ...me(), body: { name: 'Morning', instructions, schedule, ...more } }).expect(201)).body.id as string;
  const routine = async (id: string) => (await get<RoutineItem[]>('/assistant/routines')).find((r) => r.id === id)!;
  const until = async <T>(fn: () => Promise<T | false | undefined>): Promise<T> => { for (const stop = Date.now() + 8000; ;) { const v = await fn(); if (v) return v; if (Date.now() > stop) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 50)); } };

  it('runs on time, once, and writes the result by mail', async () => {
    const id = await add('Sum up my day', { byEmail: true });
    const due = new Date((await routine(id)).nextRunAt!);
    expect(toWall(due, TZ).slice(11)).toBe('07:00');
    await Promise.all([clock.sweep(due), clock.sweep(due)]);
    const done = await until(async () => { const r = await routine(id); return r.runs[0]?.status === 'COMPLETE' && r; });
    expect(done.runs).toHaveLength(1);
    expect(new Date(done.nextRunAt!).getTime()).toBe(due.getTime() + 86_400_000);
    const note = await until(async () => (await bell()).find((n) => n.type === 'assistant.routineDone'));
    expect(note.params).toEqual({ name: 'Morning', href: `/assistant?thread=${done.runs[0]!.threadId}` });
    const mail = await until(async () => (await emails.getJobs(['waiting'])).find((j) => j.data.to === nila.email && (j.data.vars as { subject?: string }).subject === 'Morning'));
    expect((mail.data.vars as { body: string }).body).toContain('You said: Sum up my day');
    // It has its own place and does not crowd the conversations, but can be carried on.
    expect((await get<{ id: string }[]>('/assistant/threads')).map((x) => x.id)).not.toContain(done.runs[0]!.threadId);
    expect(await get<unknown[]>(`/assistant/executions?threadId=${done.runs[0]!.threadId}`)).toHaveLength(1);
    await t.api('patch', `/assistant/routines/${id}`, { ...inOrg(boss), body: { isActive: false } }).expect(404);
    await t.api('post', `/assistant/routines/${id}/run`, inOrg(boss)).expect(404);
    await t.api('patch', `/assistant/routines/${id}`, { ...me(), body: { isActive: false } }).expect(204);
    await clock.sweep(new Date(Date.now() + 40 * 86_400_000));
    expect((await routine(id)).runs).toHaveLength(1);
  });

  it('waits for a yes instead of acting alone', async () => {
    const id = await add(calls(['remember', { fact: 'Learned at night' }]));
    await t.api('post', `/assistant/routines/${id}/run`, me()).expect(204);
    const note = await until(async () => (await bell()).find((n) => n.type === 'assistant.approval'));
    const [r] = await get<RunItem[]>(`/assistant/executions?threadId=${new URL(note.params.href!, 'http://x').searchParams.get('thread')}`);
    expect(r!.status).toBe('WAITING_APPROVAL');
    await answer(r!, true);
    expect((await get<PersonalMemoryItem[]>('/assistant/memory')).map((m) => m.content)).toContain('Learned at night');
  });

  it('gives up after five failures in a row, and starts afresh when switched on again', async () => {
    const id = await add('Look at this [fail]');
    for (let i = 1; i <= 5; i++) await clock.perform(boss.org, id);
    const off = await routine(id);
    expect(off).toMatchObject({ isActive: false, nextRunAt: null, errorCode: 'AI_UNAVAILABLE' });
    expect((await bell()).map((n) => n.type).filter((x) => x.startsWith('assistant.routineF') || x.startsWith('assistant.routineO'))).toEqual(['assistant.routineOff', ...Array<string>(4).fill('assistant.routineFailed')]);
    await t.api('patch', `/assistant/routines/${id}`, { ...me(), body: { isActive: true } }).expect(204);
    expect(await routine(id)).toMatchObject({ isActive: true, errorCode: null, nextRunAt: expect.any(String) });
  });

  it('takes everything personal along when someone leaves the workspace', async () => {
    const { agentId } = await get<AssistantOverview>('/assistant');
    const id = await add('Still here?');
    const members = await get<{ id: string; userId: string }[]>('/organizations/current/members', inOrg(boss));
    await t.api('delete', `/organizations/current/members/${members.find((m) => m.userId === nila.userId)!.id}`, inOrg(boss)).expect(204);
    const where = { organizationId: boss.org, userId: nila.userId }, p = t.prisma;
    const left = await Promise.all([p.assistant.count({ where }), p.personalTask.count({ where }), p.reminder.count({ where }), p.personalMemory.count({ where }), p.personalConnection.count({ where }), p.assistantRoutine.count({ where }), p.agent.count({ where: { id: agentId } }), p.agentExecution.count({ where }), p.knowledgeBase.count({ where: { ownerId: nila.userId } })]);
    expect(left).toEqual(Array(9).fill(0));
    await clock.perform(boss.org, id); // a job that was still queued does nothing
  });
});
