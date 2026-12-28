import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

describe('sign-up and sign-in', () => {
  it('stores an Argon2id hash and sets a locked-down cookie', async () => {
    const user = await t.signUp('Nila');
    const row = await t.prisma.user.findUniqueOrThrow({ where: { id: user.userId } });
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
    const login = await t.api('post', '/auth/login', { body: { email: user.email.toUpperCase(), password: PASSWORD } }).expect(204);
    expect(login.headers['set-cookie']![0]).toMatch(/HttpOnly/);
    expect(login.headers['set-cookie']![0]).toMatch(/SameSite=Lax/);
  });

  it('never stores raw session tokens', async () => {
    const user = await t.signUp('Hash');
    const raw = user.cookie.split('=')[1]!;
    expect(await t.prisma.session.count({ where: { tokenHash: raw } })).toBe(0);
  });

  it('rejects a taken address, a wrong password and an unknown address', async () => {
    const user = await t.signUp('Dup');
    const dup = await t.api('post', '/auth/register', { body: { name: 'X', email: user.email, password: PASSWORD } }).expect(409);
    expect(dup.body.error.code).toBe('EMAIL_TAKEN');
    const wrong = await t.api('post', '/auth/login', { body: { email: user.email, password: 'nope nope nope' } }).expect(401);
    const unknown = await t.api('post', '/auth/login', { body: { email: 'ghost@example.lk', password: 'nope nope nope' } }).expect(401);
    expect(wrong.body.error.code).toBe(unknown.body.error.code);
  });

  it('reports which fields are invalid', async () => {
    const res = await t.api('post', '/auth/register', { body: { name: '', email: 'x', password: 'short' }, ip: '10.9.0.1' }).expect(400);
    expect(res.body.error.details).toEqual(expect.arrayContaining([
      { field: 'name', message: 'required' }, { field: 'email', message: 'email' }, { field: 'password', message: 'passwordShort' },
    ]));
  });

  it('limits password guessing per account, across IP addresses', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) {
      statuses.push((await t.api('post', '/auth/login', { body: { email: 'target@example.lk', password: 'guess' }, ip: `10.7.0.${i}` })).status);
    }
    expect(statuses.slice(0, 8)).toEqual(Array(8).fill(401));
    expect(statuses.slice(8)).toEqual([429, 429]);
  });

  it('locks out a suspended user immediately', async () => {
    const user = await t.signUp('Sus');
    await t.prisma.user.update({ where: { id: user.userId }, data: { suspendedAt: new Date() } });
    await t.api('get', '/auth/me', { cookie: user.cookie }).expect(403);
  });
});

describe('cross-site requests', () => {
  it('blocks writes from another origin, and cookie writes without an origin', async () => {
    const user = await t.signUp('Csrf');
    await t.api('patch', '/users/me', { cookie: user.cookie, body: { name: 'Evil' }, origin: 'https://evil.example' }).expect(403);
    await t.api('patch', '/users/me', { cookie: user.cookie, body: { name: 'Evil' }, origin: null }).expect(403);
    await t.api('patch', '/users/me', { cookie: user.cookie, body: { name: 'Good' } }).expect(204);
  });
});

describe('sessions', () => {
  it('rotates, tolerates a parallel request, and revokes on later reuse', async () => {
    const user = await t.signUp('Rotate');
    const fresh = t.cookieOf(await t.api('post', '/auth/refresh', { cookie: user.cookie }).expect(204));
    expect(fresh).not.toBe(user.cookie);
    await t.api('get', '/auth/me', { cookie: user.cookie }).expect(200); // inside the grace period
    await t.prisma.session.updateMany({ where: { userId: user.userId }, data: { rotatedAt: new Date(Date.now() - 120_000) } });
    await t.api('get', '/auth/me', { cookie: user.cookie }).expect(401); // stolen token replayed
    await t.api('get', '/auth/me', { cookie: fresh }).expect(401); // so the whole session ends
  });

  it('logs out, and cannot revoke someone else\'s session', async () => {
    const [a, b] = [await t.signUp('A'), await t.signUp('B')];
    const theirs = (await t.api('get', '/auth/sessions', { cookie: b.cookie })).body[0].id;
    await t.api('delete', `/auth/sessions/${theirs}`, { cookie: a.cookie }).expect(404);
    await t.api('post', '/auth/logout', { cookie: a.cookie }).expect(204);
    await t.api('get', '/auth/me', { cookie: a.cookie }).expect(401);
  });
});

describe('password reset and verification', () => {
  it('resets once, ends every session, and keeps quiet about unknown addresses', async () => {
    const user = await t.signUp('Reset');
    await t.api('post', '/auth/forgot-password', { body: { email: 'ghost2@example.lk' } }).expect(204);
    await t.api('post', '/auth/forgot-password', { body: { email: user.email } }).expect(204);
    const token = await t.emailToken(user.email, 'reset');
    await t.api('post', '/auth/reset-password', { body: { token, password: 'a brand new password' } }).expect(204);
    await t.api('post', '/auth/reset-password', { body: { token, password: 'another new password' } }).expect(400);
    await t.api('get', '/auth/me', { cookie: user.cookie }).expect(401);
    await t.api('post', '/auth/login', { body: { email: user.email, password: 'a brand new password' } }).expect(204);
  });

  it('will not accept a reset token as an email confirmation', async () => {
    const user = await t.signUp('Cross', false);
    await t.api('post', '/auth/forgot-password', { body: { email: user.email } }).expect(204);
    await t.api('post', '/auth/verify-email', { body: { token: await t.emailToken(user.email, 'reset') } }).expect(400);
  });

  it('grants starting credits once, after confirmation', async () => {
    const user = await t.signUp('Credits', false);
    const credits = async () => (await t.api('get', '/billing/credits', { cookie: user.cookie, org: user.org }).expect(200)).body.available;
    expect(await credits()).toBe(0);
    const token = await t.emailToken(user.email, 'verify');
    const results = await Promise.all([1, 2, 3].map(() => t.api('post', '/auth/verify-email', { body: { token }, ip: '10.8.0.1' })));
    expect(results.map((r) => r.status).sort()).toEqual([204, 400, 400]);
    expect(await credits()).toBe(500);
  });
});
