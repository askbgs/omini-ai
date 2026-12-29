import type { AdminOverview, AdminUsage, AdminUser, AdminUserDetail, AdminWorkspaceDetail, AdminJobs, AuditItem, MeResponse, MemberItem, NotificationItem, Page, RoleList, TicketDetail, TicketItem, TwoStepState } from '@omniai/shared';
import { platformSettingsSchema, withNeeds } from '@omniai/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { codeAt, base32, stepOf } from '../dist/modules/auth/totp.js';
import { AssistantClock } from '../dist/modules/assistant/clock.js';
import { Switchboard } from '../dist/modules/platform/switchboard.js';
import { WorkflowStarter } from '../dist/modules/workflows/starter.js';
import { PASSWORD, startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>;
type User = Awaited<ReturnType<typeof t.signUp>>;
let admin: User, user: User, n = 0;
const as = (u: User) => ({ cookie: u.cookie, org: u.org }), root = () => ({ cookie: admin.cookie });
const get = async <T>(path: string, who: object) => (await t.api('get', path, who).expect(200)).body as T;
const code = async (r: request.Test, status: number) => { const { body } = await r.expect(status); return (body as { error: { code: string } }).error.code; };
const newIp = () => `10.9.0.${++n % 250}`;
const login = (email: string, password = PASSWORD, ip = newIp()) => t.api('post', '/auth/login', { body: { email, password }, ip });
const step = () => Math.floor(Date.now() / 30_000);
/** Codes work once, so a test that needs a second one has to look at the next half minute. */
const forget = (u: User) => t.prisma.user.update({ where: { id: u.userId }, data: { totpLastStep: 0 } });
const switchOn = async (u: User) => {
  const { secret } = (await t.api('post', '/auth/two-step/setup', { ...as(u), body: { password: PASSWORD } }).expect(200)).body as { secret: string };
  const { codes } = (await t.api('post', '/auth/two-step/enable', { ...as(u), body: { code: codeAt(secret, step()) } }).expect(200)).body as { codes: string[] };
  await forget(u);
  return { secret, codes };
};
const settings = (change: object) => t.api('put', '/admin/platform', { ...root(), body: { ...platformSettingsSchema.parse({}), ...change } });
const notes = async (u: User) => (await get<{ items: NotificationItem[] }>('/notifications', as(u))).items.map((i) => i.type);

beforeAll(async () => {
  t = await startApp();
  admin = await t.signUp('Sboss');
  await t.prisma.user.update({ where: { id: admin.userId }, data: { platformRole: 'ADMIN' } });
});
beforeEach(async () => { user = await t.signUp('Snila'); });
afterAll(async () => { await t.prisma.systemSetting.deleteMany({ where: { key: 'platform' } }); await t.stop(); });

it('a deleted workspace lets nobody in, not even its owner', async () => {
  await t.api('get', '/billing/credits', as(user)).expect(200);
  await t.prisma.organization.update({ where: { id: user.org }, data: { deletedAt: new Date() } });
  expect(await code(t.api('get', '/billing/credits', as(user)), 403)).toBe('FORBIDDEN');
});

describe('two-step login', () => {
  it('makes the codes that the standard describes', () => {
    // RFC 6238, appendix B, shortened to six digits.
    const secret = base32(Buffer.from('12345678901234567890'));
    for (const [sec, want] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']] as const) expect(codeAt(secret, Math.floor(sec / 30))).toBe(want);
    const now = 1_800_000_000_000, s = now / 30_000;
    expect([-2, -1, 0, 1, 2].map((d) => stepOf(secret, codeAt(secret, s + d), now) !== null)).toEqual([false, true, true, true, false]);
  });

  it('is off until a code from the app comes back, and stores nothing readable', async () => {
    expect(await code(t.api('post', '/auth/two-step/setup', { ...as(user), body: { password: 'wrong password' } }), 400)).toBe('WRONG_PASSWORD');
    const { secret, uri } = (await t.api('post', '/auth/two-step/setup', { ...as(user), body: { password: PASSWORD } }).expect(200)).body as { secret: string; uri: string };
    expect(uri).toContain(`secret=${secret.toUpperCase()}&issuer=OmniAI`);
    expect(await code(t.api('post', '/auth/two-step/enable', { ...as(user), body: { code: codeAt(secret, step() + 40) } }), 400)).toBe('TWO_STEP_CODE');
    await login(user.email).expect(204);
    const { codes } = (await t.api('post', '/auth/two-step/enable', { ...as(user), body: { code: codeAt(secret, step()) } }).expect(200)).body as { codes: string[] };
    expect(codes).toHaveLength(10);
    const stored = JSON.stringify([await t.prisma.user.findUnique({ where: { id: user.userId } }), await t.prisma.recoveryCode.findMany()]);
    for (const x of [secret, secret.toUpperCase(), ...codes, ...codes.map((c) => c.replace('-', ''))]) expect(stored).not.toContain(x);
    // The device that logged in with the password alone is out; this one stays.
    expect(await t.prisma.session.count({ where: { userId: user.userId, revokedAt: null } })).toBe(1);
    expect(await get<TwoStepState>('/auth/two-step', as(user))).toMatchObject({ enabled: true, codesLeft: 10 });
  });

  it('gives no session for the password alone, and takes each code once', async () => {
    const { secret, codes } = await switchOn(user);
    const first = await login(user.email).expect(200);
    expect(first.headers['set-cookie']).toBeUndefined();
    const ticket = (first.body as { ticket: string }).ticket, now = codeAt(secret, step());
    const enter = (c: string, k = ticket) => t.api('post', '/auth/login/code', { body: { ticket: k, code: c }, ip: newIp() });
    expect(await code(enter('000000' === now ? '111111' : '000000'), 400)).toBe('TWO_STEP_CODE');
    const ok = await enter(`${now.slice(0, 3)} ${now.slice(3)}`).expect(204);
    await t.api('get', '/auth/me', { cookie: t.cookieOf(ok) }).expect(200);
    expect(await code(enter(now), 401)).toBe('TWO_STEP_EXPIRED'); // the ticket is used up
    const again = ((await login(user.email).expect(200)).body as { ticket: string }).ticket;
    expect(await code(enter(now, again), 400)).toBe('TWO_STEP_CODE'); // somebody looked over the shoulder
    await enter(codes[0]!.toUpperCase(), again).expect(204);
    const third = ((await login(user.email).expect(200)).body as { ticket: string }).ticket;
    expect(await code(enter(codes[0]!, third), 400)).toBe('TWO_STEP_CODE');
    expect(await code(enter(codes[1]!, 'x'.repeat(43)), 401)).toBe('TWO_STEP_EXPIRED');
    expect(await notes(user)).toContain('security.codeUsed');
  });

  it('two requests with the same code: one gets in', async () => {
    const { secret } = await switchOn(user);
    const tickets = await Promise.all([1, 2].map(async () => ((await login(user.email).expect(200)).body as { ticket: string }).ticket)), c = codeAt(secret, step());
    const got = await Promise.all(tickets.map((ticket) => t.api('post', '/auth/login/code', { body: { ticket, code: c }, ip: newIp() })));
    expect(got.map((r) => r.status).sort()).toEqual([204, 400]);
  });

  it('stops guessing for the person, whatever address it comes from', async () => {
    const { secret } = await switchOn(user);
    const { ticket } = (await login(user.email).expect(200)).body as { ticket: string }, right = codeAt(secret, step());
    const enter = (c: string) => t.api('post', '/auth/login/code', { body: { ticket, code: c }, ip: newIp() });
    // Ten tries in all. Switching it on was the first.
    for (let i = 0; i < 9; i++) expect(await code(enter(right === '123456' ? '654321' : '123456'), 400)).toBe('TWO_STEP_CODE');
    expect(await code(enter(codeAt(secret, step())), 429)).toBe('RATE_LIMITED'); // even the right one
  });

  it('is switched off only with password and code; a password reset does not get around it', async () => {
    const { secret } = await switchOn(user);
    const off = (body: object) => t.api('post', '/auth/two-step/disable', { ...as(user), body });
    expect(await code(off({ password: 'wrong password', code: codeAt(secret, step()) }), 400)).toBe('WRONG_PASSWORD');
    await t.api('post', '/auth/forgot-password', { body: { email: user.email }, ip: newIp() }).expect(204);
    await t.api('post', '/auth/reset-password', { body: { token: await t.emailToken(user.email, 'reset'), password: 'another long password' }, ip: newIp() }).expect(204);
    expect((await login(user.email, 'another long password').expect(200)).body).toHaveProperty('ticket');
    const cookie = t.cookieOf(await t.api('post', '/auth/login/code', { body: { ticket: ((await login(user.email, 'another long password').expect(200)).body as { ticket: string }).ticket, code: codeAt(secret, step()) }, ip: newIp() }).expect(204));
    await forget(user);
    await t.api('post', '/auth/two-step/disable', { cookie, body: { password: 'another long password', code: codeAt(secret, step()) } }).expect(204);
    await login(user.email, 'another long password').expect(204);
    expect(await notes({ ...user, cookie })).toContain('security.twoStepOff');
  });

  it('tells the person about a login from a new kind of device', async () => {
    const from = (ua: string) => request(t.app.getHttpServer()).post('/api/v1/auth/login').set('origin', 'http://localhost:3000').set('x-forwarded-for', newIp()).set('user-agent', ua).send({ email: user.email, password: PASSWORD }).expect(204);
    await from('Mozilla/5.0 (Windows NT 10.0) Chrome/140.0.1 Safari/537.36');
    expect((await notes(user)).filter((x) => x === 'security.newLogin')).toHaveLength(1);
    await from('Mozilla/5.0 (Windows NT 10.0) Chrome/141.0.7 Safari/537.36'); // the same browser after an update
    expect((await notes(user)).filter((x) => x === 'security.newLogin')).toHaveLength(1);
    expect((await get<AuditItem[]>('/auth/activity', as(user)))[0]).toMatchObject({ action: 'user.logged_in', metadata: { device: 'Chrome, Windows' } });
  });
});

describe('roles of a workspace', () => {
  const BUSINESS = (u: User) => t.api('post', `/admin/billing/workspaces/${u.org}/plan`, { ...root(), body: { plan: 'BUSINESS' } }).expect(204);
  const add = (u: User, name: string, permissions: string[]) => t.api('post', '/organizations/current/roles', { ...as(u), body: { name, permissions } });

  it('needs a plan that includes them', async () => {
    expect((await get<RoleList>('/organizations/current/roles', as(user)))).toMatchObject({ allowed: false, roles: [{ id: 'OWNER', builtIn: true, members: 1 }, { id: 'ADMIN' }, { id: 'MEMBER' }, { id: 'VIEWER' }] });
    expect(await code(add(user, 'Accountant', ['billing.read']), 409)).toBe('PLAN_ROLES');
  });

  it('gives exactly the rights that were ticked, at once', async () => {
    await BUSINESS(user);
    expect(withNeeds(['whatsapp.manage'])).toEqual(['org.read', 'members.read', 'whatsapp.use', 'whatsapp.manage']);
    const { id } = (await add(user, 'Accountant', ['billing.manage']).expect(201)).body as { id: string };
    expect((await add(user, 'accountant', []).expect(409)).body).toMatchObject({ error: { details: [{ field: 'name', message: 'taken' }] } });
    const kumar = await t.join(user, id, 'Skumar'), k = { cookie: kumar.cookie, org: user.org };
    expect((await get<MeResponse>('/auth/me', k)).organizations.find((o) => o.id === user.org)).toMatchObject({ role: 'CUSTOM', roleName: 'Accountant', permissions: expect.arrayContaining(['org.read', 'members.read', 'billing.read', 'billing.manage']) });
    await t.api('get', '/billing/invoices', k).expect(200);
    await t.api('get', '/chat/conversations', k).expect(403);
    expect((await get<MemberItem[]>('/organizations/current/members', as(user))).find((m) => m.userId === kumar.userId)).toMatchObject({ role: id, roleName: 'Accountant' });
    await t.api('put', `/organizations/current/roles/${id}`, { ...as(user), body: { name: 'Chat only', permissions: ['chat.use'] } }).expect(200);
    await t.api('get', '/billing/invoices', k).expect(403);
    await t.api('get', '/chat/conversations', k).expect(200);
    expect(await code(t.api('delete', `/organizations/current/roles/${id}`, as(user)), 409)).toBe('ROLE_IN_USE');
    const member = (await get<MemberItem[]>('/organizations/current/members', as(user))).find((m) => m.userId === kumar.userId)!;
    await t.api('patch', `/organizations/current/members/${member.id}`, { ...as(user), body: { role: 'MEMBER' } }).expect(204);
    await t.api('delete', `/organizations/current/roles/${id}`, as(user)).expect(204);
  });

  it('nobody can reach further than their own rights, or into another workspace', async () => {
    await BUSINESS(user);
    const owner = as(user), big = ((await add(user, 'Money', ['billing.manage']).expect(201)).body as { id: string }).id, people = ((await add(user, 'People', ['members.invite', 'members.manage']).expect(201)).body as { id: string }).id;
    const boss = await t.join(user, 'ADMIN', 'Sadmin'), hr = await t.join(user, people, 'Shr'), a = { cookie: boss.cookie, org: user.org }, h = { cookie: hr.cookie, org: user.org };
    const members = await get<MemberItem[]>('/organizations/current/members', owner), idOf = (u: User) => members.find((m) => m.userId === u.userId)!.id;
    const change = (who: object, whom: User, role: string) => t.api('patch', `/organizations/current/members/${idOf(whom)}`, { ...who, body: { role } });
    // Administrators have no right to spend money, so they cannot give it away, build it or remove it.
    await change(a, boss, big).expect(403); await change(a, boss, 'OWNER').expect(403); await change(a, user, 'VIEWER').expect(403);
    await t.api('post', '/organizations/current/roles', { ...a, body: { name: 'Trick', permissions: ['billing.manage'] } }).expect(403);
    await t.api('put', `/organizations/current/roles/${big}`, { ...a, body: { name: 'Money', permissions: [] } }).expect(403);
    await t.api('delete', `/organizations/current/roles/${big}`, a).expect(403);
    await change(h, hr, 'ADMIN').expect(403); await change(h, boss, 'VIEWER').expect(403); await change(h, hr, 'MEMBER').expect(403);
    await t.api('put', `/organizations/current/roles/${people}`, { ...h, body: { name: 'People', permissions: ['members.manage', 'audit.read'] } }).expect(403);
    await t.api('post', '/organizations/current/invitations', { ...h, body: { email: 'x@example.lk', role: 'ADMIN' } }).expect(403);
    expect((await get<RoleList>('/organizations/current/roles', h)).roles.filter((r) => r.canGive).map((r) => r.id)).toEqual(['VIEWER', people]);
    // Another workspace.
    const other = await t.signUp('Sother');
    await BUSINESS(other);
    await t.api('put', `/organizations/current/roles/${big}`, { ...as(other), body: { name: 'x', permissions: [] } }).expect(404);
    await t.api('delete', `/organizations/current/roles/${big}`, as(other)).expect(404);
    await t.api('post', '/organizations/current/invitations', { ...as(other), body: { email: 'x@example.lk', role: big } }).expect(404);
    const m = await t.prisma.organizationMember.findFirstOrThrow({ where: { organizationId: other.org } });
    await expect(t.prisma.organizationMember.update({ where: { id: m.id }, data: { roleId: big } })).rejects.toThrow(/another workspace/);
    expect((await get<RoleList>('/organizations/current/roles', as(other))).roles).toHaveLength(4);
  });
});

describe('the people who run the platform', () => {
  const CHANGES = (id: string, org: string): [('post' | 'put' | 'get'), string, object?][] => [
    ['post', `/admin/users/${id}/suspend`, { reason: 'x' }], ['post', `/admin/users/${id}/unsuspend`], ['post', `/admin/users/${id}/logout`], ['post', `/admin/users/${id}/confirm`], ['post', `/admin/users/${id}/two-step/reset`], ['put', `/admin/users/${id}/role`, { role: 'ADMIN' }],
    ['post', `/admin/workspaces/${org}/suspend`, { reason: 'x' }], ['post', `/admin/workspaces/${org}/unsuspend`], ['get', '/admin/platform'], ['put', '/admin/platform', {}], ['get', '/admin/usage'], ['get', '/admin/audit/export'], ['get', '/admin/billing'], ['post', `/admin/billing/workspaces/${org}/credits`, { credits: 5, reason: 'x' }], ['get', '/admin/ai'], ['get', '/admin/email'], ['get', '/admin/google'],
  ];
  const LOOKS = (id: string, org: string) => ['/admin/overview', '/admin/jobs', '/admin/users', `/admin/users/${id}`, `/admin/workspaces/${org}`, '/admin/billing/workspaces', '/admin/audit', '/admin/support'];

  it('support staff look, administrators change, everyone else sees nothing', async () => {
    const helper = await t.signUp('Shelper');
    for (const path of LOOKS(user.userId, user.org)) await t.api('get', path, as(user)).expect(403);
    for (const [m, path, body] of CHANGES(admin.userId, admin.org)) await t.api(m, path, { ...as(user), body }).expect(403);
    await t.api('put', `/admin/users/${helper.userId}/role`, { ...root(), body: { role: 'SUPPORT' } }).expect(204);
    for (const path of LOOKS(user.userId, user.org)) await t.api('get', path, as(helper)).expect(200);
    for (const [m, path, body] of CHANGES(user.userId, user.org)) await t.api(m, path, { ...as(helper), body }).expect(403);
    await t.api('put', `/admin/users/${admin.userId}/role`, { ...root(), body: { role: 'USER' } }).expect(409); // not yourself
    await t.api('put', `/admin/users/${helper.userId}/role`, { ...root(), body: { role: 'USER' } }).expect(204);
    await t.api('get', '/admin/overview', as(helper)).expect(403);
  });

  it('suspends a person at once, and lets them back in', async () => {
    const act = (what: string, body?: object) => t.api('post', `/admin/users/${user.userId}/${what}`, { ...root(), body });
    await act('suspend', { reason: 'Spam' }).expect(204);
    await t.api('get', '/auth/me', as(user)).expect(401);
    expect(await code(login(user.email), 403)).toBe('ACCOUNT_SUSPENDED');
    // A session that was made at the same moment is no way in either.
    await t.prisma.session.updateMany({ where: { userId: user.userId }, data: { revokedAt: null } });
    expect(await code(t.api('get', '/auth/me', as(user)), 403)).toBe('ACCOUNT_SUSPENDED');
    await t.prisma.session.updateMany({ where: { userId: user.userId }, data: { revokedAt: new Date() } });
    expect((await get<Page<AdminUser>>(`/admin/users?filter=suspended&q=${user.email}`, root())).items).toMatchObject([{ suspended: true, email: user.email }]);
    expect(await get<AdminUserDetail>(`/admin/users/${user.userId}`, root())).toMatchObject({ suspendedReason: 'Spam', sessions: 0, memberships: [{ role: 'OWNER' }] });
    await act('unsuspend').expect(204);
    await login(user.email).expect(204);
    expect(await code(t.api('post', `/admin/users/${admin.userId}/suspend`, { ...root(), body: { reason: 'x' } }), 409)).toBe('NOT_YOURSELF');
  });

  it('confirms an address and helps after a lost phone', async () => {
    const late = await t.signUp('Slate', false);
    await t.api('post', `/admin/users/${late.userId}/confirm`, root()).expect(204); await t.api('post', `/admin/users/${late.userId}/confirm`, root()).expect(204);
    expect((await get<{ available: number }>('/billing/credits', as(late))).available).toBe(500); // once
    await switchOn(user);
    await t.api('post', `/admin/users/${user.userId}/two-step/reset`, root()).expect(204);
    await login(user.email).expect(204);
    expect(await notes(user)).toContain('security.twoStepOff');
  });

  it('suspends a workspace: nobody works in it and nothing runs, but help is open', async () => {
    const w = await t.prisma.workflow.create({ data: { organizationId: user.org, name: 'x', draft: {}, isActive: true, version: 1, trigger: 'manual', publicToken: `tok-${user.org}` } as never });
    const start = () => t.app.get(WorkflowStarter).start({ id: w.id, organizationId: user.org, version: 1, name: 'x' }, { trigger: 'webhook', input: {} });
    await t.api('post', `/admin/workspaces/${user.org}/suspend`, { ...root(), body: { reason: 'Unpaid work for a scam' } }).expect(204);
    expect(await code(t.api('get', '/dashboard', as(user)), 403)).toBe('WORKSPACE_SUSPENDED');
    expect((await get<MeResponse>('/auth/me', as(user))).organizations[0]).toMatchObject({ suspended: true });
    await expect(start()).rejects.toMatchObject({ code: 'WF_INACTIVE' });
    expect(await (t.app.get(AssistantClock) as unknown as { context: (o: string, u: string) => Promise<unknown> }).context(user.org, user.userId)).toBeNull();
    expect(await t.app.get(Switchboard).mayWork(user.org, 'whatsapp')).toBe(false);
    await t.api('post', '/support/tickets', { ...as(user), body: { organizationId: user.org, subject: 'Why?', body: 'Please tell me.' } }).expect(201);
    expect(await get<AdminWorkspaceDetail>(`/admin/workspaces/${user.org}`, root())).toMatchObject({ suspendedReason: 'Unpaid work for a scam', members: [{ email: user.email }] });
    await t.api('post', `/admin/workspaces/${user.org}/unsuspend`, root()).expect(204);
    await t.api('get', '/dashboard', as(user)).expect(200);
    expect(await start()).toBeTruthy();
    const log = JSON.stringify(await get('/audit', as(user)));
    expect(log).toContain('org.suspended');
    for (const secret of ['scam', 'Sboss', admin.userId]) expect(log).not.toContain(secret);
  });

  it('sees numbers, queues and failures, but no content', async () => {
    await t.prisma.usageRecord.create({ data: { organizationId: user.org, userId: user.userId, module: 'chat', provider: 'OPENROUTER', model: 'a/failing', status: 'FAILED', errorCode: 'AI_BUSY', costUsd: '0.5', millicredits: 600_000n, durationMs: 1, requestId: 'x' } });
    const o = await get<AdminOverview>('/admin/overview', root()), u = await get<AdminUsage>('/admin/usage?days=7', root()), j = await get<AdminJobs>('/admin/jobs', root());
    expect(o.signups).toHaveLength(30); expect(o.signups.at(-1)!.users).toBeGreaterThan(5); expect(o.todo.failed24).toBeGreaterThan(0);
    expect(u.days).toHaveLength(7);
    expect(u.byWorkspace.find((w) => w.id === user.org)).toMatchObject({ credits: 600, costUsd: 0.5 });
    expect(u.byModel.find((m) => m.model === 'a/failing')).toMatchObject({ requests: 1, failed: 1 });
    expect(j.failures.find((f) => f.detail === 'a/failing')).toMatchObject({ area: 'chat', code: 'AI_BUSY' });
    expect(j.database).not.toBeNull();
    expect(j.queues.find((q) => q.name === 'billing')).toMatchObject({ ok: true }); // its worker runs in this process
  });
});

describe('switches', () => {
  it('closes a module for everyone, or all but some', async () => {
    await settings({ features: { images: { mode: 'OFF' }, workflows: { mode: 'SOME', workspaces: [user.org] } } }).expect(204);
    const other = await t.signUp('Sothers');
    expect(await code(t.api('get', '/images', as(user)), 403)).toBe('FEATURE_OFF');
    await t.api('get', '/workflows', as(user)).expect(200); await t.api('get', '/workflows', as(other)).expect(403);
    const { organizations: [o] } = await get<MeResponse>('/auth/me', as(other));
    expect(o!.features).not.toContain('images'); expect(o!.features).not.toContain('workflows'); expect(o!.features).toContain('chat');
    await settings({}).expect(204);
    await t.api('get', '/workflows', as(other)).expect(200);
  });
  it('closes the door for strangers, not for people who were invited', async () => {
    await settings({ registration: false }).expect(204);
    expect((await t.api('get', '/platform').expect(200)).body).toMatchObject({ registration: false, seller: { name: expect.any(String) } });
    const guest = `guest.${Date.now()}@example.lk`, up = (email: string) => t.api('post', '/auth/register', { body: { name: 'G', email, password: PASSWORD }, ip: newIp() });
    expect(await code(up(guest), 403)).toBe('REGISTRATION_CLOSED');
    await t.api('post', '/organizations/current/invitations', { ...as(user), body: { email: guest, role: 'MEMBER' } }).expect(201);
    await up(guest).expect(204);
    await settings({}).expect(204);
  });
  it('shows an announcement in the language of the reader', async () => {
    await settings({ announcement: { on: true, en: 'Maintenance tonight', ta: 'இன்றிரவு பராமரிப்பு', si: '' } }).expect(204);
    expect((await get<MeResponse>('/auth/me', as(user))).announcement).toBe('Maintenance tonight');
    await t.api('patch', '/users/me', { ...as(user), body: { locale: 'ta' } }).expect(204);
    expect((await get<MeResponse>('/auth/me', as(user))).announcement).toBe('இன்றிரவு பராமரிப்பு');
    await settings({}).expect(204);
    expect((await get<MeResponse>('/auth/me', as(user))).announcement).toBeNull();
  });
  it('can demand two-step login from staff, by somebody who has it', async () => {
    expect(await code(settings({ staffTwoStep: true }), 409)).toBe('TWO_STEP_FIRST');
    const { secret } = await switchOn(admin), helper = await t.signUp('Shelp2');
    await settings({ staffTwoStep: true }).expect(204);
    await t.api('put', `/admin/users/${helper.userId}/role`, { ...root(), body: { role: 'SUPPORT' } }).expect(204);
    expect(await code(t.api('get', '/admin/overview', as(helper)), 403)).toBe('TWO_STEP_REQUIRED');
    expect((await get<MeResponse>('/auth/me', as(helper))).twoStepMissing).toBe(true);
    await switchOn(helper);
    await t.api('get', '/admin/overview', as(helper)).expect(200);
    expect(await code(t.api('post', '/auth/two-step/disable', { ...root(), body: { password: PASSWORD, code: codeAt(secret, step()) } }), 403)).toBe('TWO_STEP_REQUIRED');
    await settings({}).expect(204);
  });
});

describe('activity', () => {
  it('shows a workspace its own log only, to those who may read it', async () => {
    const other = await t.signUp('Sneighbour'), viewer = await t.join(user, 'VIEWER', 'Sviewer');
    await t.api('patch', '/organizations/current', { ...as(user), body: { name: 'Tea House' } }).expect(200);
    const { items } = await get<Page<AuditItem>>('/audit', as(user));
    expect(items[0]).toMatchObject({ action: 'org.updated', actorName: 'Snila', metadata: { name: 'Tea House' }, ip: '10.0.0.1' });
    expect(JSON.stringify(await get('/audit', as(other)))).not.toContain('Tea House');
    await t.api('get', '/audit', { cookie: viewer.cookie, org: user.org }).expect(403);
    await t.api('get', '/audit', { cookie: other.cookie, org: user.org }).expect(403);
    expect((await get<Page<AuditItem>>('/audit?area=member', as(user))).items.every((i) => i.action.startsWith('member.'))).toBe(true);
    expect((await get<Page<AuditItem>>(`/audit?person=${viewer.userId}`, as(user))).items.map((i) => i.action)).toEqual(['member.joined']);
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    expect((await get<Page<AuditItem>>(`/audit?from=${today}&to=${today}`, as(user))).items.length).toBeGreaterThan(2);
    expect((await get<Page<AuditItem>>('/audit?to=2020-01-01', as(user))).items).toEqual([]);
    expect((await get<Page<AuditItem>>('/audit?area=admin', as(user))).items).toEqual([]);
  });
  it('exports a file that no spreadsheet runs, and pages through everything', async () => {
    await t.api('patch', '/organizations/current', { ...as(user), body: { name: '=HYPERLINK("http://bad")' } }).expect(200);
    await t.prisma.user.update({ where: { id: user.userId }, data: { name: '=1+1' } });
    for (let i = 0; i < 60; i++) await t.prisma.auditLog.create({ data: { action: 'chat.shared', organizationId: user.org, actorName: '=1+1', createdAt: new Date(Date.now() - i * 1000) } });
    const r = await t.api('get', '/audit/export', as(user)).expect(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.text).toContain(`"'=1+1"`); expect(r.text).not.toMatch(/(^|,)"?=/m);
    const first = await get<Page<AuditItem>>('/audit', as(user)), second = await get<Page<AuditItem>>(`/audit?cursor=${first.nextCursor}`, as(user));
    expect(first.items).toHaveLength(50);
    expect(new Set([...first.items, ...second.items].map((i) => i.id)).size).toBe(50 + second.items.length);
  });
  it('is searched by the platform, and nobody can change or shorten it', async () => {
    await login(user.email, 'wrong password').expect(401);
    const { items } = await get<Page<AuditItem>>(`/admin/audit?q=${user.email}`, root());
    expect(items.map((i) => i.action)).toEqual(expect.arrayContaining(['user.login_failed', 'user.registered', 'org.created']));
    expect(items.find((i) => i.action === 'org.created')!.workspace).toBeTruthy();
    await expect(t.prisma.auditLog.updateMany({ data: { action: 'x' } })).rejects.toThrow();
    await expect(t.prisma.auditLog.deleteMany({ where: { actorId: user.userId } })).rejects.toThrow(/cannot be deleted/);
  });
});

describe('support', () => {
  it('is between the person and the staff', async () => {
    const colleague = await t.join(user, 'ADMIN', 'Scolleague'), open = { ...as(user), body: { organizationId: user.org, subject: 'Card refused', body: 'It says no.' } };
    const { id } = (await t.api('post', '/support/tickets', open).expect(201)).body as { id: string };
    await t.api('get', `/support/tickets/${id}`, { cookie: colleague.cookie, org: user.org }).expect(404);
    await t.api('post', `/support/tickets/${id}/messages`, { cookie: colleague.cookie, body: { body: 'x' } }).expect(404);
    await t.api('post', '/support/tickets', { ...as(colleague), body: { ...open.body, organizationId: admin.org } }).expect(403);
    expect(await notes(admin)).toContain('support.new');
    expect((await get<Page<TicketItem>>('/admin/support?status=OPEN', root())).items.find((x) => x.id === id)).toMatchObject({ from: { email: user.email } });
    await t.api('post', `/admin/support/${id}/messages`, { ...root(), body: { body: 'Try again now.' } }).expect(204);
    const mine = await get<TicketDetail>(`/support/tickets/${id}`, as(user));
    expect(mine).toMatchObject({ status: 'ANSWERED', messages: [{ staff: false, author: 'Snila' }, { staff: true, author: null, body: 'Try again now.' }] });
    expect(JSON.stringify(mine)).not.toContain('Sboss');
    expect(await notes(user)).toContain('support.answered');
    await t.api('post', `/support/tickets/${id}/close`, as(user)).expect(204);
    await t.api('post', `/support/tickets/${id}/messages`, { ...as(user), body: { body: 'Still broken' } }).expect(204);
    expect((await get<TicketItem[]>('/support/tickets', as(user)))[0]).toMatchObject({ status: 'OPEN' });
  });
});
