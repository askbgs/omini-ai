import { platformSettingsSchema, type MeResponse, type PublicPrices } from '@omniai/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { startFakeOpenRouter } from '../../../tests/fake-openrouter.mjs';
import { codeAt } from '../dist/modules/auth/totp.js';
import { PASSWORD, startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>, admin: Awaited<ReturnType<typeof t.signUp>>, n = 0;
let fake: { state: { outside: { google: { person?: Record<string, unknown>; refused?: boolean } } }; close: () => Promise<void> };
const HOME = 'http://localhost:3000';
const cookies = (r: { headers: Record<string, unknown> }) => ((r.headers['set-cookie'] as string[] | undefined) ?? []).map((c) => c.split(';')[0]!);
const begin = async (query = '') => { const r = await t.api('get', `/auth/google/start${query}`, { origin: null }).expect(302); return { to: r.headers.location!, mine: cookies(r).find((c) => c.startsWith('omniai_google=')) ?? '' }; };
const atGoogle = async (to: string) => new URL((await fetch(to, { redirect: 'manual' })).headers.get('location')!);
const back = (url: URL, cookie: string) => t.api('get', url.pathname.replace('/api/v1', '') + url.search, { origin: null, cookie });
/** The whole way: our link, Google's page, and back. */
async function visit(person: Record<string, unknown>, query = '') {
  fake.state.outside.google.person = person;
  const { to, mine } = await begin(query), r = await back(await atGoogle(to), mine).expect(302);
  return { to: r.headers.location!, session: cookies(r).find((c) => /^(__Host-)?omniai_session=./.test(c)) ?? null, all: cookies(r) };
}
const me = async (cookie: string) => (await t.api('get', '/auth/me', { cookie }).expect(200)).body as MeResponse;
const person = (name: string, more: object = {}) => ({ sub: `g-${++n}-${Date.now()}`, email: `${name.toLowerCase()}.${n}.${Date.now()}@gmail.com`, name, ...more });
const swap = async (on: boolean) => t.api('put', '/admin/google/login', { cookie: admin.cookie, body: { on } });

beforeAll(async () => {
  fake = await startFakeOpenRouter(4556);
  t = await startApp();
  await t.prisma.systemSetting.deleteMany({ where: { key: 'google' } });
  admin = await t.signUp('Gadmin');
  await t.prisma.user.update({ where: { id: admin.userId }, data: { platformRole: 'ADMIN' } });
});
beforeEach(async () => { const keys = await t.redis.keys('rl:*'); if (keys.length) await t.redis.del(...keys); fake.state.outside.google.person = undefined; fake.state.outside.google.refused = false; });
afterAll(async () => { await t.prisma.systemSetting.deleteMany({ where: { key: 'google' } }); await t.stop(); await fake.close(); });

describe('signing in with Google', () => {
  it('is off until an administrator turns it on, and stays as it was when the keys change', async () => {
    expect((await begin()).to).toBe(`${HOME}/login?problem=GOOGLE_NOT_READY`);
    expect((await swap(true)).status).toBe(409);
    const keys = () => t.api('put', '/admin/google', { cookie: admin.cookie, body: { clientId: '1-a.apps.googleusercontent.com', clientSecret: 'google-secret-123' } }).expect(204);
    await keys();
    expect((await t.api('get', '/platform').expect(200)).body.google).toBe(false);
    expect((await begin()).to).toContain('GOOGLE_NOT_READY');
    expect((await t.api('put', '/admin/google/login', { cookie: (await t.signUp('Nobody')).cookie, body: { on: true } })).status).toBe(403);
    expect((await swap(true)).status).toBe(204);
    await keys();
    expect((await t.api('get', '/platform').expect(200)).body.google).toBe(true);
    expect((await t.api('get', '/admin/google', { cookie: admin.cookie }).expect(200)).body).toMatchObject({ login: true, loginRedirectUrl: `${HOME}/api/v1/auth/google/callback` });
  });

  it('makes a confirmed account with starting credits, and knows it again', async () => {
    const p = person('Nimal'), first = await visit(p, '?locale=ta&next=/billing/plans');
    expect(first.to).toBe(`${HOME}/billing/plans`);
    expect(first.all).toContain('locale=ta');
    const who = await me(first.session!);
    expect(who).toMatchObject({ user: { email: p.email, name: 'Nimal', emailVerified: true, hasPassword: false, locale: 'ta' }, mustConfirmEmail: false });
    expect(await t.prisma.creditTransaction.count({ where: { organizationId: who.organizations[0]!.id, type: 'PROMOTIONAL_ALLOCATION' } })).toBe(1);
    // The address at Google may change. The person stays the same.
    const again = await visit({ ...p, email: `other.${p.email}` });
    expect((await me(again.session!)).user.id).toBe(who.user.id);
    expect(await t.prisma.user.count({ where: { email: `other.${p.email}` } })).toBe(0);
    // No password works for such an account.
    expect((await t.api('post', '/auth/login', { body: { email: p.email, password: PASSWORD } })).status).toBe(401);
  });

  it('only goes to pages of this site afterwards', async () => {
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/x\n/evil']) expect((await visit(person('Next'), `?next=${encodeURIComponent(bad)}`)).to).toBe(`${HOME}/`);
  });

  it('refuses a way back that began in another browser, was used already or was made up', async () => {
    fake.state.outside.google.person = person('Csrf');
    const { to, mine } = await begin(), url = await atGoogle(to);
    const failed = `${HOME}/login?problem=GOOGLE_LOGIN`;
    expect((await back(url, '').expect(302)).headers.location).toBe(failed);
    expect((await back(url, (await begin()).mine).expect(302)).headers.location).toBe(failed);
    expect((await back(url, mine).expect(302)).headers.location).toBe(`${HOME}/`);
    expect((await back(url, mine).expect(302)).headers.location).toBe(failed);
  });

  it.each([['another app', { aud: 'someone-else' }], ['another maker', { iss: 'https://evil.example' }], ['another visit', { nonce: 'old' }], ['long ago', { exp: 1000 }], ['an unconfirmed address', { email_verified: false }]])('refuses an answer for %s', async (_, wrong) => {
    const p = person('Wrong', wrong), r = await visit(p);
    expect(r).toMatchObject({ to: `${HOME}/login?problem=GOOGLE_LOGIN`, session: null });
    expect(await t.prisma.user.count({ where: { email: p.email } })).toBe(0);
  });

  it('goes back quietly if somebody changes their mind', async () => {
    fake.state.outside.google.refused = true;
    expect(await visit({}, '?next=/chat')).toMatchObject({ to: `${HOME}/login?next=%2Fchat`, session: null });
  });

  it('joins a confirmed account with the same Gmail address and leaves its password alone', async () => {
    const u = await t.signUp('Joined'), email = `joined.${Date.now()}@gmail.com`;
    await t.prisma.user.update({ where: { id: u.userId }, data: { email } });
    const r = await visit(person('Joined', { email }));
    expect((await me(r.session!)).user).toMatchObject({ id: u.userId, hasPassword: true });
    await t.api('get', '/auth/me', { cookie: u.cookie }).expect(200);
    // A second Google account with that address is somebody new, for example after the address changed hands.
    expect(await visit(person('Second', { email }))).toMatchObject({ to: `${HOME}/login?problem=GOOGLE_PASSWORD`, session: null });
  });

  it('takes an account that a stranger opened with the address away from the stranger', async () => {
    const thief = await t.signUp('Thief', false), email = `victim.${Date.now()}@gmail.com`;
    await t.prisma.user.update({ where: { id: thief.userId }, data: { email } });
    const r = await visit(person('Victim', { email })), who = await me(r.session!);
    expect(who.user).toMatchObject({ id: thief.userId, hasPassword: false, emailVerified: true });
    await t.api('get', '/auth/me', { cookie: thief.cookie }).expect(401);
    expect((await t.api('post', '/auth/login', { body: { email, password: PASSWORD } })).status).toBe(401);
  });

  it('asks for the password where the address proves too little, or too much hangs on it', async () => {
    const refused = async (u: { userId: string }, email: string, more: object = {}) => { await t.prisma.user.update({ where: { id: u.userId }, data: { email } }); expect(await visit(person('X', { email, ...more }))).toMatchObject({ to: `${HOME}/login?problem=GOOGLE_PASSWORD`, session: null }); };
    await refused(await t.signUp('Outside'), `boss.${Date.now()}@example.lk`);
    const staff = await t.signUp('Staff', false);
    await t.prisma.user.update({ where: { id: staff.userId }, data: { platformRole: 'ADMIN' } });
    await refused(staff, `staff.${Date.now()}@gmail.com`);
    await t.prisma.user.update({ where: { id: staff.userId }, data: { platformRole: 'USER' } });
    // A company whose mail Google runs is fine.
    const u = await t.signUp('Company'), email = `company.${Date.now()}@example.lk`;
    await t.prisma.user.update({ where: { id: u.userId }, data: { email } });
    expect((await me((await visit(person('Company', { email, hd: 'example.lk' }))).session!)).user.id).toBe(u.userId);
  });

  it('still asks for the code where two-step login is on', async () => {
    const p = person('Twostep'), cookie = (await visit(p)).session!;
    await t.api('post', '/auth/set-password', { cookie, body: { newPassword: PASSWORD } }).expect(204);
    const { secret } = (await t.api('post', '/auth/two-step/setup', { cookie, body: { password: PASSWORD } }).expect(200)).body as { secret: string };
    await t.api('post', '/auth/two-step/enable', { cookie, body: { code: codeAt(secret, Math.floor(Date.now() / 30_000)) } }).expect(200);
    const r = await visit(p, '?next=/chat');
    expect(r.session).toBeNull();
    const ticket = /^http:\/\/localhost:3000\/login\?next=%2Fchat#code=(.+)$/.exec(r.to)![1]!;
    const done = await t.api('post', '/auth/login/code', { body: { ticket, code: codeAt(secret, Math.floor(Date.now() / 30_000) + 1) } });
    expect(done.status).toBeLessThan(300);
    expect((await me(cookies(done).find((c) => c.includes('omniai_session='))!)).user.email).toBe(p.email);
  });

  it('keeps suspended people and closed doors shut', async () => {
    const p = person('Bad'), who = await me((await visit(p)).session!);
    await t.prisma.user.update({ where: { id: who.user.id }, data: { suspendedAt: new Date() } });
    expect(await visit(p)).toMatchObject({ to: `${HOME}/login?problem=ACCOUNT_SUSPENDED`, session: null });
    const doors = (registration: boolean) => t.api('put', '/admin/platform', { cookie: admin.cookie, body: { ...platformSettingsSchema.parse({}), registration } }).expect(204);
    await doors(false);
    try {
      expect((await t.api('get', '/platform')).body.registration).toBe(false);
      expect(await visit(person('Late'))).toMatchObject({ to: `${HOME}/login?problem=REGISTRATION_CLOSED`, session: null });
    } finally { await doors(true); }
  });

  it('sets a first password only soon after a login, and only once', async () => {
    const p = person('Fresh'), cookie = (await visit(p)).session!, who = await me(cookie);
    expect((await t.api('post', '/users/me/delete', { cookie, body: { password: 'x' } })).body.error.code).toBe('PASSWORD_MISSING');
    expect((await t.api('post', '/auth/change-password', { cookie, body: { currentPassword: 'x', newPassword: PASSWORD } })).body.error.code).toBe('PASSWORD_MISSING');
    const set = () => t.api('post', '/auth/set-password', { cookie, body: { newPassword: PASSWORD } });
    await t.prisma.session.updateMany({ where: { userId: who.user.id }, data: { createdAt: new Date(Date.now() - 3_600_000) } });
    expect((await set()).body.error.code).toBe('LOGIN_AGAIN');
    await t.prisma.session.updateMany({ where: { userId: who.user.id }, data: { createdAt: new Date() } });
    await set().expect(204);
    expect((await set()).status).toBe(409);
    expect((await t.api('post', '/auth/login', { body: { email: p.email, password: PASSWORD } })).status).toBe(204);
    await t.api('post', '/users/me/delete', { cookie, body: { password: PASSWORD } }).expect(204);
    // Coming back makes a new account, without the starting credits.
    const later = await me((await visit(p)).session!);
    expect(later.user.id).not.toBe(who.user.id);
    expect(await t.prisma.creditTransaction.count({ where: { organizationId: later.organizations[0]!.id, type: 'PROMOTIONAL_ALLOCATION' } })).toBe(0);
  });
});

it('shows prices to visitors, and nothing about how to pay', async () => {
  const p = (await t.api('get', '/billing/prices').expect(200)).body as PublicPrices;
  expect(Object.keys(p).sort()).toEqual(['packs', 'payable', 'plans']);
  expect(p.plans.map((x) => x.key)).toEqual(['FREE', 'STARTER', 'PRO', 'BUSINESS']);
  expect(p.payable).toEqual({ LKR: false, USD: false });
});
