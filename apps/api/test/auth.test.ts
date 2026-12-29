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

  describe('confirming the address with a code', () => {
    type Who = Awaited<ReturnType<typeof t.signUp>>;
    const enter = (u: Who, code: string, ip = '10.8.0.1') => t.api('post', '/auth/verify-email', { cookie: u.cookie, body: { code }, ip });
    const ask = (u: Who, again: boolean) => t.api('post', '/auth/send-code', { cookie: u.cookie, body: { again }, ip: '10.8.0.2' });
    const older = (u: Who, ms: number) => t.prisma.$executeRaw`UPDATE verification_tokens SET created_at = created_at - ${ms} * interval '1 millisecond' WHERE user_id = ${u.userId}::uuid`;
    const wrong = (code: string) => (code === '000000' ? '111111' : '000000');

    it('opens nothing before, and everything afterwards, with the starting credits once', async () => {
      const u = await t.signUp('Gate', false), org = { cookie: u.cookie, org: u.org };
      expect((await t.api('get', '/auth/me', org).expect(200)).body).toMatchObject({ mustConfirmEmail: true, user: { emailVerified: false } });
      for (const path of ['/billing/credits', '/notifications', '/chat/conversations', '/agents', '/auth/sessions', '/organizations/current/members']) expect((await t.api('get', path, org).expect(403)).body.error.code).toBe('EMAIL_NOT_CONFIRMED');
      expect((await t.api('post', '/organizations/invitations/accept', { cookie: u.cookie, body: { token: 'x'.repeat(43) } }).expect(403)).body.error.code).toBe('EMAIL_NOT_CONFIRMED');
      await t.api('post', '/auth/refresh', org).expect(204);
      const again = t.cookieOf(await t.api('post', '/auth/login', { body: { email: u.email, password: 'correct horse battery' } }).expect(204));
      await t.api('get', '/notifications', { cookie: again }).expect(403); // logging in again is no way round

      const code = (await t.emailCode(u.email))!;
      expect(code).toMatch(/^\d{6}$/);
      const stored = JSON.stringify(await t.prisma.verificationToken.findMany({ where: { userId: u.userId } }));
      expect(stored).not.toContain(code);
      await t.api('post', '/auth/verify-email', { body: { code }, ip: '10.8.0.9' }).expect(401); // only for the person who is signed in
      const other = await t.signUp('Stranger', false);
      if ((await t.emailCode(other.email)) !== code) expect((await enter(other, code)).status).toBe(400);
      expect((await t.prisma.user.findUniqueOrThrow({ where: { id: other.userId } })).emailVerifiedAt).toBeNull();
      await Promise.all([1, 2, 3].map(() => enter(u, `${code.slice(0, 3)} ${code.slice(3)}`)));
      expect((await t.api('get', '/billing/credits', org).expect(200)).body.available).toBe(500);
      expect((await t.api('get', '/auth/me', org).expect(200)).body.mustConfirmEmail).toBe(false);
    });

    it('allows five tries, also when they come at the same moment', async () => {
      const u = await t.signUp('Guess', false), code = (await t.emailCode(u.email))!;
      const answers = await Promise.all(Array.from({ length: 12 }, () => enter(u, wrong(code))));
      expect(answers.filter((r) => r.body.error.code === 'EMAIL_CODE')).toHaveLength(5);
      expect((await enter(u, code).expect(400)).body.error.code).toBe('EMAIL_CODE_EXPIRED'); // the right one is too late now
      await older(u, 61_000);
      expect((await ask(u, false).expect(200)).body.wait).toBe(60); // a dead code is replaced without asking
      await enter(u, (await t.emailCode(u.email))!).expect(204);
    });

    it('sends one code at a time, and not too many', async () => {
      const u = await t.signUp('Again', false), first = (await t.emailCode(u.email))!;
      expect((await ask(u, true).expect(200)).body.wait).toBeGreaterThan(50); // too early: nothing is sent
      expect(await t.emailCode(u.email)).toBe(first);
      await older(u, 61_000);
      expect((await ask(u, false).expect(200)).body.wait).toBe(0); // the first still works
      await Promise.all([ask(u, true), ask(u, true), ask(u, true)]);
      expect(await t.prisma.verificationToken.count({ where: { userId: u.userId } })).toBe(2);
      const second = (await t.emailCode(u.email))!;
      if (second !== first) expect((await enter(u, first).expect(400)).body.error.code).toBe('EMAIL_CODE');
      for (let i = 0; i < 4; i++) { await older(u, 61_000); await ask(u, true).expect(200); }
      await older(u, 61_000);
      await ask(u, true).expect(429);
      await t.prisma.verificationToken.updateMany({ where: { userId: u.userId, consumedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await enter(u, (await t.emailCode(u.email))!).expect(400)).body.error.code).toBe('EMAIL_CODE_EXPIRED');
    });

    it('keeps only the email settings open for an administrator, so that they can be repaired', async () => {
      const u = await t.signUp('Fixer', false);
      await t.api('get', '/admin/email', { cookie: u.cookie }).expect(403);
      await t.prisma.user.update({ where: { id: u.userId }, data: { platformRole: 'ADMIN' } });
      await t.api('get', '/admin/email', { cookie: u.cookie }).expect(200);
      expect((await t.api('get', '/admin/overview', { cookie: u.cookie }).expect(403)).body.error.code).toBe('EMAIL_NOT_CONFIRMED');
    });

    it('counts the link for a new password as a confirmation, because it came by email', async () => {
      const u = await t.signUp('Link', false);
      await t.api('post', '/auth/forgot-password', { body: { email: u.email } }).expect(204);
      await t.api('post', '/auth/reset-password', { body: { token: await t.emailToken(u.email, 'reset'), password: 'a brand new password' } }).expect(204);
      expect((await t.prisma.user.findUniqueOrThrow({ where: { id: u.userId } })).emailVerifiedAt).not.toBeNull();
    });
  });
});
