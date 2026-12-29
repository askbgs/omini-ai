import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminEmailOverview } from '@omniai/shared';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { startFakeOpenRouter } from '../../../tests/fake-openrouter.mjs';
import { startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>;
let fake: { state: { emails: { from: string; to: string[]; subject: string }[] }; close: () => Promise<void> };
let boss: Awaited<ReturnType<typeof t.signUp>>;
const input = { apiKey: 're_live_secret_9876', fromName: 'OmniAI', fromAddress: 'hello@omniai.lk' };
const save = (body: object, cookie = boss.cookie) => t.api('put', '/admin/email', { cookie, body });
const overview = async () => (await t.api('get', '/admin/email', { cookie: boss.cookie }).expect(200)).body as AdminEmailOverview;
const emailEnabled = async () => (await t.api('get', '/auth/me', { cookie: boss.cookie }).expect(200)).body.emailEnabled as boolean;

beforeAll(async () => {
  fake = await startFakeOpenRouter(4556);
  t = await startApp();
  await t.prisma.systemSetting.deleteMany({ where: { key: 'email' } });
  boss = await t.signUp('Boss');
  await t.prisma.user.update({ where: { id: boss.userId }, data: { platformRole: 'ADMIN' } });
});
afterAll(async () => { await t.prisma.systemSetting.deleteMany({ where: { key: 'email' } }); await t.stop(); await fake.close(); });

describe('email settings', () => {
  it('are closed to everyone but platform administrators', async () => {
    const owner = await t.signUp('Mailowner');
    await t.api('get', '/admin/email', { cookie: owner.cookie }).expect(403);
    await save(input, owner.cookie).expect(403);
    await t.api('delete', '/admin/email', { cookie: owner.cookie }).expect(403);
  });

  it('save nothing when the test email fails, and say why', async () => {
    for (const [change, code] of [
      [{ apiKey: 're_wrong_key' }, 'EMAIL_KEY_INVALID'],
      [{ fromAddress: 'hello@unverified.lk' }, 'EMAIL_DOMAIN_UNVERIFIED'],
      [{ apiKey: '' }, 'VALIDATION_FAILED'],
      [{ fromName: 'Evil <x@y.lk>' }, 'VALIDATION_FAILED'],
      [{ fromName: 'Evil\r\nBcc: x' }, 'VALIDATION_FAILED'],
    ] as const) expect((await save({ ...input, ...change }).expect(400)).body.error.code).toBe(code);
    expect(fake.state.emails).toHaveLength(0);
    expect((await overview()).source).toBeNull();
  });

  it('send a test, then keep the key encrypted and never return it', async () => {
    await save(input).expect(204);
    expect(fake.state.emails.at(-1)).toMatchObject({ from: 'OmniAI <hello@omniai.lk>', to: [boss.email] });
    const row = await t.prisma.systemSetting.findUniqueOrThrow({ where: { key: 'email' } });
    expect(JSON.stringify(row)).not.toContain('live_secret');
    const seen = await overview();
    expect(seen).toMatchObject({ source: 'saved', keyHint: '…9876', testOnly: false });
    expect(JSON.stringify(seen)).not.toContain('live_secret');
    await save({ ...input, apiKey: '', fromName: 'Omni' }).expect(204); // keeps the key
    expect(fake.state.emails.at(-1)!.from).toBe('Omni <hello@omniai.lk>');
  });

  it('do not lock people out while only the shared test sender is set', async () => {
    await save({ ...input, fromAddress: 'onboarding@resend.dev' }).expect(204);
    expect((await overview()).testOnly).toBe(true);
    expect(await emailEnabled()).toBe(false);
    // No confirmation email can arrive, so the starting credits must not wait for one.
    const newcomer = await t.signUp('Newcomer', false);
    await t.api('get', '/notifications', { cookie: newcomer.cookie }).expect(200); // nor may anybody be shut out
    expect((await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: newcomer.org } })).balance).toBeGreaterThan(0n);
    expect((await t.api('post', '/auth/forgot-password', { body: { email: boss.email } }).expect(503)).body.error.code).toBe('EMAIL_DISABLED');
  });

  it('can be removed', async () => {
    await t.api('delete', '/admin/email', { cookie: boss.cookie }).expect(204);
    expect((await overview()).source).toBeNull();
    expect(await emailEnabled()).toBe(true); // back to the environment's setting
  });
});
