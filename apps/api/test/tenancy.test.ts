import { withTenant } from '@omniai/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrganizationsService } from '../dist/modules/organizations/organizations.service.js';
import { startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>;
type User = Awaited<ReturnType<typeof t.signUp>>;
let alice: User, bob: User;
beforeAll(async () => {
  t = await startApp();
  alice = await t.signUp('Alice');
  bob = await t.signUp('Bob');
});
afterAll(() => t.stop());

describe('cross-tenant access through the API', () => {
  it.each([
    ['get', '/dashboard'], ['get', '/organizations/current/members'], ['get', '/organizations/current/invitations'],
    ['get', '/billing/credits'], ['get', '/billing/transactions'], ['get', '/billing/subscription'], ['patch', '/organizations/current'],
  ] as const)('refuses %s %s for a non-member', async (method, path) => {
    await t.api(method, path, { cookie: bob.cookie, org: alice.org, ...(method === 'patch' && { body: { name: 'Hacked' } }) }).expect(403);
  });

  it('refuses a missing or malformed workspace header', async () => {
    await t.api('get', '/dashboard', { cookie: bob.cookie }).expect(403);
    await t.api('get', '/dashboard', { cookie: bob.cookie, org: "' OR 1=1" }).expect(403);
  });

  it('cannot touch another tenant\'s member by id from inside its own workspace', async () => {
    const [target] = (await t.api('get', '/organizations/current/members', { cookie: alice.cookie, org: alice.org })).body;
    await t.api('delete', `/organizations/current/members/${target.id}`, { cookie: bob.cookie, org: bob.org }).expect(404);
    await t.api('patch', `/organizations/current/members/${target.id}`, { cookie: bob.cookie, org: bob.org, body: { role: 'VIEWER' } }).expect(404);
  });
});

describe('cross-tenant access through the database', () => {
  it('hides other tenants even when a query forgets its filter', async () => {
    await withTenant(t.prisma, bob.org, async (tx) => {
      expect((await tx.organization.findMany()).map((o) => o.id)).toEqual([bob.org]);
      expect((await tx.creditWallet.findMany()).map((w) => w.organizationId)).toEqual([bob.org]);
      expect((await tx.organizationMember.findMany()).every((m) => m.organizationId === bob.org)).toBe(true);
      expect((await tx.user.findMany({ select: { id: true } })).map((u) => u.id)).toEqual([bob.userId]);
      expect((await tx.auditLog.findMany()).every((a) => a.organizationId === bob.org)).toBe(true);
    });
  });

  it('refuses writes into another tenant', async () => {
    await expect(withTenant(t.prisma, bob.org, (tx) => tx.auditLog.create({ data: { action: 'x', organizationId: alice.org } }))).rejects.toThrow(/row-level security/);
    const changed = await withTenant(t.prisma, bob.org, (tx) => tx.organization.updateMany({ where: { id: alice.org }, data: { name: 'Hacked' } }));
    expect(changed.count).toBe(0);
  });

  it('cannot read password hashes, sessions or tokens', async () => {
    await expect(withTenant(t.prisma, bob.org, (tx) => tx.user.findMany({ select: { passwordHash: true } }))).rejects.toThrow(/permission denied/);
    await expect(withTenant(t.prisma, bob.org, (tx) => tx.session.findMany())).rejects.toThrow(/permission denied/);
    await expect(withTenant(t.prisma, bob.org, (tx) => tx.verificationToken.findMany())).rejects.toThrow(/permission denied/);
  });

  it('does not leave the tenant role behind on pooled connections', async () => {
    await Promise.all(Array.from({ length: 20 }, () => withTenant(t.prisma, bob.org, (tx) => tx.organization.count())));
    const rows = await Promise.all(Array.from({ length: 20 }, () => t.prisma.$queryRaw<{ u: string; o: string | null }[]>`SELECT current_user::text u, current_setting('app.org_id', true) o`));
    expect(rows.flat().every((r) => r.u !== 'omniai_tenant' && !r.o)).toBe(true);
  });

  it('has row-level security on every table with an organization_id', async () => {
    const open = await t.prisma.$queryRaw`
      SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND a.attname = 'organization_id' AND NOT c.relrowsecurity`;
    expect(open).toEqual([]);
  });
});

describe('members and roles', () => {
  it('invites, joins, enforces roles and seats', async () => {
    const owner = await t.signUp('Owner');
    const as = (u: User) => ({ cookie: u.cookie, org: owner.org });
    const admin = await t.join(owner, 'ADMIN', 'Admin');
    const viewer = await t.join(owner, 'VIEWER', 'Viewer');

    const full = await t.api('post', '/organizations/current/invitations', { ...as(owner), body: { email: 'one.more@example.lk', role: 'MEMBER' } }).expect(409);
    expect(full.body.error).toMatchObject({ code: 'MEMBER_LIMIT_REACHED', details: { limit: 3 } });

    await t.api('get', '/billing/credits', as(viewer)).expect(403);
    expect((await t.api('get', '/dashboard', as(viewer)).expect(200)).body).toMatchObject({ credits: null, activity: null });
    await t.api('patch', '/organizations/current', { ...as(viewer), body: { name: 'No' } }).expect(403);

    const members = (await t.api('get', '/organizations/current/members', as(owner))).body as { id: string; userId: string }[];
    const idOf = (u: User) => members.find((m) => m.userId === u.userId)!.id;
    await t.api('patch', `/organizations/current/members/${idOf(admin)}`, { ...as(admin), body: { role: 'OWNER' } }).expect(403); // no self-promotion
    await t.api('delete', `/organizations/current/members/${idOf(owner)}`, as(admin)).expect(403);
    await t.api('delete', `/organizations/current/members/${idOf(admin)}`, as(viewer)).expect(403);
    const last = await t.api('delete', `/organizations/current/members/${idOf(owner)}`, as(owner)).expect(409);
    expect(last.body.error.code).toBe('LAST_OWNER');

    await t.api('delete', `/organizations/current/members/${idOf(viewer)}`, as(viewer)).expect(204); // leaving is allowed
    await t.api('get', '/dashboard', as(viewer)).expect(403);
  });

  it('keeps an owner when two owners step down at once', async () => {
    // Calls the service directly: over HTTP the two requests rarely overlap closely enough to race.
    const service = t.app.get(OrganizationsService);
    const a = await t.signUp('Own1');
    const b = await t.join(a, 'OWNER', 'Own2');
    const where = { organizationId: a.org };
    const [{ roleId }] = (await t.prisma.organizationMember.findMany({ where })) as [{ roleId: string }];
    for (let round = 0; round < 8; round++) {
      const members = await t.prisma.organizationMember.findMany({ where, include: { user: true } });
      const results = await Promise.allSettled(members.map((m) => service.removeMember({
        requestId: 'race', ip: '::1', userAgent: null, user: m.user, sessionId: 'x', org: { id: a.org, memberId: m.id, role: 'OWNER', permissions: [] },
      }, m.id)));
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const left = await t.prisma.organizationMember.findMany({ where });
      const gone = [a.userId, b.userId].find((id) => id !== left[0]!.userId)!;
      await t.prisma.organizationMember.create({ data: { ...where, userId: gone, roleId } });
    }
  });

  it('ties an invitation to its address and lets it be used once', async () => {
    const owner = await t.signUp('Inviter');
    const { body } = await t.api('post', '/organizations/current/invitations', { cookie: owner.cookie, org: owner.org, body: { email: 'someone@example.lk', role: 'MEMBER' } }).expect(201);
    const token = new URL(body.url).searchParams.get('token');
    const res = await t.api('post', '/organizations/invitations/accept', { cookie: bob.cookie, body: { token } }).expect(403);
    expect(res.body.error.code).toBe('INVITATION_EMAIL_MISMATCH');
    await t.api('delete', `/organizations/current/invitations/${body.id}`, { cookie: owner.cookie, org: owner.org }).expect(204);
    await t.api('post', '/organizations/invitations/preview', { body: { token } }).expect(400);
  });
});
