import { Injectable } from '@nestjs/common';
import { Prisma, type Role, type Tx } from '@omniai/database';
import { addMonth, MAX_ROLES, PERMISSIONS, ROLE_KEYS, type InvitationItem, type InvitationPreview, type Locale, type MemberItem, type Permission, type RoleItem, type RoleKey, type RoleList } from '@omniai/shared';
import { randomUUID } from 'node:crypto';
import { randomToken, sha256, type Env } from '@omniai/shared/server';
import { Inject } from '@nestjs/common';
import type { AuthedContext, OrgContext, RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { CreditsService } from '@omniai/database';
import { MailService } from '../mail/mail.service.js';

type WithRights = Role & { permissions: { permissionKey: string }[] };
const isOwner = (r: Role) => !r.organizationId && r.key === 'OWNER';
/** What the outside calls a role: the key of a built-in one, or the id of one of the workspace. */
export const ref = (r: Role) => (r.organizationId ? r.id : r.key);
/** Only an owner may create, change or remove an owner. Anyone else only roles that can do no more than they can themselves. */
const mayTouch = (ctx: OrgContext, r: WithRights) => ctx.org.role === 'OWNER' || (!isOwner(r) && r.permissions.every((p) => ctx.org.permissions.includes(p.permissionKey as Permission)));

const INVITE_LIFETIME = 7 * 86_400_000;

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly db: Database,
    private readonly audit: AuditService,
    private readonly credits: CreditsService,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Creates the workspace with its owner, Free subscription and an empty wallet. */
  async create(tx: Tx, ctx: RequestContext, userId: string, name: string) {
    const [plan, role] = await Promise.all([
      tx.plan.findUniqueOrThrow({ where: { key: 'FREE' } }),
      this.role(tx, 'OWNER'),
    ]);
    const org = await tx.organization.create({
      data: {
        name,
        members: { create: { userId, roleId: role.id } },
        subscription: { create: { planId: plan.id } },
        wallet: { create: {} },
      },
    });
    await this.audit.record(tx, ctx, 'org.created', org.id, { name });
    return org;
  }

  /**
   * Starting credits are granted once per person, not per workspace, and only after the email is
   * confirmed (when email works at all). Otherwise free credits could be farmed.
   */
  async grantSignupCredits(tx: Tx, ctx: RequestContext, userId: string) {
    const { count } = await tx.user.updateMany({ where: { id: userId, signupCreditsGrantedAt: null }, data: { signupCreditsGrantedAt: new Date() } });
    if (!count) return;
    const first = await tx.organizationMember.findFirst({
      where: { userId, role: { key: 'OWNER', organizationId: null } },
      orderBy: { createdAt: 'asc' },
      include: { organization: { include: { subscription: { include: { plan: true } } } } },
    });
    const amount = first?.organization.subscription?.plan.monthlyMillicredits;
    if (!first || !amount) return;
    await this.credits.grant(tx, first.organizationId, amount, 'PROMOTIONAL_ALLOCATION', `signup:${userId}`, { plan: true });
    // From now on this workspace gets the free allowance every month. Further workspaces of the same person do not.
    const now = new Date();
    await tx.subscription.updateMany({ where: { organizationId: first.organizationId, currentPeriodEnd: null }, data: { currentPeriodStart: now, currentPeriodEnd: addMonth(now, now.getUTCDate()), anchorDay: now.getUTCDate() } });
    const credits = String(Number(amount) / 1000);
    await this.audit.record(tx, ctx, 'credits.granted', first.organizationId, { credits });
    await tx.notification.create({ data: { userId, type: 'credits.granted', params: { credits } } });
  }

  async rename(ctx: OrgContext, name: string) {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const org = await tx.organization.update({ where: { id: ctx.org.id }, data: { name }, select: { id: true, name: true } });
      await this.audit.record(tx, ctx, 'org.updated', ctx.org.id, { name });
      return org;
    });
  }

  members(ctx: OrgContext): Promise<MemberItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const rows = await tx.organizationMember.findMany({
        orderBy: { createdAt: 'asc' },
        select: { id: true, createdAt: true, role: true, user: { select: { id: true, name: true, email: true } } },
      });
      return rows.map((m) => ({
        id: m.id, userId: m.user.id, name: m.user.name, email: m.user.email, role: ref(m.role), roleName: m.role.name, joinedAt: m.createdAt.toISOString(),
      }));
    });
  }

  invitations(ctx: OrgContext): Promise<InvitationItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const rows = await tx.invitation.findMany({
        where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, email: true, expiresAt: true, role: true },
      });
      return rows.map((i) => ({ id: i.id, email: i.email, role: ref(i.role), roleName: i.role.name, expiresAt: i.expiresAt.toISOString() }));
    });
  }

  async invite(ctx: OrgContext, email: string, role: string) {
    const token = randomToken();
    const { invitation, organization } = await this.db.tenant(ctx.org.id, async (tx) => {
      const given = await this.give(tx, ctx, role);
      const organization = await this.lockOrg(tx, ctx.org.id);
      if (await tx.organizationMember.findFirst({ where: { user: { email } }, select: { id: true } })) throw new AppError(409, 'ALREADY_MEMBER');
      const open = await tx.invitation.findFirst({ where: { email, acceptedAt: null, revokedAt: null } });
      if (open && open.expiresAt > new Date()) throw new AppError(409, 'ALREADY_INVITED');
      if (open) await tx.invitation.update({ where: { id: open.id }, data: { revokedAt: new Date() } });
      await this.assertSeatFree(tx, ctx.org.id, true);
      const invitation = await tx.invitation.create({
        data: {
          organizationId: ctx.org.id, email, roleId: given.id, invitedById: ctx.user.id,
          tokenHash: sha256(token), expiresAt: new Date(Date.now() + INVITE_LIFETIME),
        },
        select: { id: true },
      });
      await this.audit.record(tx, ctx, 'member.invited', ctx.org.id, { email, role });
      return { invitation, organization };
    });
    const url = `${this.env.APP_URL}/invite?token=${token}`;
    // A known recipient gets their own language, anyone else the inviter's.
    const recipient = await this.db.system.user.findUnique({ where: { email }, select: { locale: true } });
    const emailed = await this.mail.send(
      { to: email, locale: (recipient?.locale ?? ctx.user.locale) as Locale, template: 'invite', vars: { inviter: ctx.user.name, organization: organization.name, url } },
      `invite-${invitation.id}`, ctx.requestId,
    );
    // The link is returned once so it can be shared by hand; only its hash is stored.
    return { id: invitation.id, url, emailed };
  }

  async revokeInvitation(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const invitation = await tx.invitation.findFirst({ where: { id, acceptedAt: null, revokedAt: null } });
      if (!invitation) throw new AppError(404, 'NOT_FOUND');
      await tx.invitation.update({ where: { id }, data: { revokedAt: new Date() } });
      await this.audit.record(tx, ctx, 'member.invite_revoked', ctx.org.id, { email: invitation.email });
    });
  }

  async previewInvitation(token: string): Promise<InvitationPreview> {
    const invitation = await this.openInvitation(this.db.system, token);
    return { organizationName: invitation.organization.name, email: invitation.email, role: ref(invitation.role), roleName: invitation.role.name };
  }

  /** Runs as the system: the caller is not a member yet, so no tenant scope applies to them. */
  async acceptInvitation(ctx: AuthedContext, token: string) {
    return this.db.system.$transaction(async (tx) => {
      const { organizationId } = await this.openInvitation(tx, token);
      await this.lockOrg(tx, organizationId);
      const invitation = await this.openInvitation(tx, token); // re-read under the lock
      if (invitation.email !== ctx.user.email) throw new AppError(403, 'INVITATION_EMAIL_MISMATCH');
      const already = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId: ctx.user.id } } });
      if (already) throw new AppError(409, 'ALREADY_MEMBER');
      await this.assertSeatFree(tx, organizationId, false);
      await tx.organizationMember.create({ data: { organizationId, userId: ctx.user.id, roleId: invitation.roleId } });
      await tx.invitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date() } });
      await tx.notification.create({
        data: { userId: invitation.invitedById, type: 'member.joined', params: { name: ctx.user.name, organization: invitation.organization.name } },
      });
      await this.audit.record(tx, ctx, 'member.joined', organizationId, { name: ctx.user.name });
      return { organizationId };
    });
  }

  async changeRole(ctx: OrgContext, memberId: string, role: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      await this.lockOrg(tx, ctx.org.id);
      const member = await this.member(tx, memberId), given = await this.give(tx, ctx, role);
      this.assertMayTouch(ctx, member.role);
      if (isOwner(member.role) && !isOwner(given)) await this.assertNotLastOwner(tx);
      await tx.organizationMember.update({ where: { id: memberId }, data: { roleId: given.id } });
      await this.audit.record(tx, ctx, 'member.role_changed', ctx.org.id, { name: member.user.name, role: given.name ?? given.key });
    });
  }

  async removeMember(ctx: OrgContext, memberId: string) {
    const self = memberId === ctx.org.memberId;
    if (!self && !ctx.org.permissions.includes('members.manage')) throw new AppError(403, 'FORBIDDEN');
    await this.db.tenant(ctx.org.id, async (tx) => {
      await this.lockOrg(tx, ctx.org.id);
      const member = await this.member(tx, memberId);
      if (!self) this.assertMayTouch(ctx, member.role);
      if (isOwner(member.role)) await this.assertNotLastOwner(tx);
      await tx.organizationMember.delete({ where: { id: memberId } });
      await this.audit.record(tx, ctx, self ? 'member.left' : 'member.removed', ctx.org.id, { name: member.user.name });
    });
  }

  // --- Roles ---

  roles(ctx: OrgContext): Promise<RoleList> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const rows = await tx.role.findMany({ include: { permissions: true, _count: { select: { members: { where: { organizationId: ctx.org.id } } } } }, orderBy: { createdAt: 'asc' } });
      const place = (r: Role) => (r.organizationId ? ROLE_KEYS.length : ROLE_KEYS.indexOf(r.key as RoleKey));
      return {
        allowed: await this.ownRoles(tx, ctx),
        roles: rows.sort((a, b) => place(a) - place(b)).map((r): RoleItem => ({ id: ref(r), name: r.name, builtIn: !r.organizationId, permissions: PERMISSIONS.filter((p) => r.permissions.some((x) => x.permissionKey === p)), members: r._count.members, canGive: mayTouch(ctx, r) })),
      };
    });
  }
  private async ownRoles(tx: Tx, ctx: OrgContext) { return ctx.user.platformRole === 'ADMIN' || (await tx.subscription.findUniqueOrThrow({ where: { organizationId: ctx.org.id }, include: { plan: true } })).plan.customRoles; }

  /** The tenant's database role can only read roles, so these three name the workspace themselves. */
  async saveRole(ctx: OrgContext, id: string | null, input: { name: string; permissions: Permission[] }): Promise<{ id: string }> {
    return this.db.system.$transaction(async (tx) => {
      await this.lockOrg(tx, ctx.org.id);
      if (!(await this.ownRoles(tx, ctx))) throw new AppError(409, 'PLAN_ROLES');
      // Nobody can hand out, or put into a role, what they do not have.
      if (input.permissions.some((p) => !ctx.org.permissions.includes(p))) throw new AppError(403, 'FORBIDDEN');
      const own = await tx.role.findMany({ where: { organizationId: ctx.org.id }, include: { permissions: true } }), old = id ? own.find((r) => r.id === id) : null;
      if (id && !old) throw new AppError(404, 'NOT_FOUND');
      if (old) this.assertMayTouch(ctx, old);
      if (own.some((r) => r.id !== id && r.name!.toLowerCase() === input.name.toLowerCase())) throw new AppError(409, 'VALIDATION_FAILED', [{ field: 'name', message: 'taken' }]);
      if (!old && own.length >= MAX_ROLES) throw new AppError(409, 'ROLE_LIMIT');
      const role = old ? await tx.role.update({ where: { id: old.id }, data: { name: input.name } }) : await tx.role.create({ data: { organizationId: ctx.org.id, key: `own-${randomUUID()}`, name: input.name } });
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      await tx.rolePermission.createMany({ data: input.permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })) });
      await this.audit.record(tx, ctx, old ? 'member.role_updated' : 'member.role_created', ctx.org.id, { name: input.name, permissions: input.permissions.join(', ') });
      return { id: role.id };
    });
  }
  async removeRole(ctx: OrgContext, id: string) {
    await this.db.system.$transaction(async (tx) => {
      await this.lockOrg(tx, ctx.org.id);
      const role = await tx.role.findFirst({ where: { id, organizationId: ctx.org.id }, include: { permissions: true } });
      if (!role) throw new AppError(404, 'NOT_FOUND');
      this.assertMayTouch(ctx, role);
      const open = { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } };
      if ((await tx.organizationMember.count({ where: { roleId: id } })) || (await tx.invitation.count({ where: { roleId: id, ...open } }))) throw new AppError(409, 'ROLE_IN_USE');
      await tx.invitation.deleteMany({ where: { roleId: id } }); // only old ones are left
      await tx.role.delete({ where: { id } });
      await this.audit.record(tx, ctx, 'member.role_removed', ctx.org.id, { name: role.name! });
    });
  }

  /** Finds the role that somebody is about to get, and checks that the caller may give it. */
  private async give(tx: Tx, ctx: OrgContext, wanted: string) {
    const builtIn = (ROLE_KEYS as readonly string[]).includes(wanted);
    const role = await tx.role.findFirst({ where: builtIn ? { key: wanted, organizationId: null } : { id: wanted, organizationId: ctx.org.id }, include: { permissions: true } });
    if (!role) throw new AppError(404, 'NOT_FOUND');
    this.assertMayTouch(ctx, role);
    return role;
  }
  private assertMayTouch(ctx: OrgContext, role: WithRights) { if (!mayTouch(ctx, role)) throw new AppError(403, 'FORBIDDEN'); }

  private async assertNotLastOwner(tx: Tx) {
    if ((await tx.organizationMember.count({ where: { role: { key: 'OWNER', organizationId: null } } })) <= 1) throw new AppError(409, 'LAST_OWNER');
  }

  private async assertSeatFree(tx: Tx, organizationId: string, countInvitations: boolean) {
    const sub = await tx.subscription.findUniqueOrThrow({ where: { organizationId }, include: { plan: true } });
    const members = await tx.organizationMember.count({ where: { organizationId } });
    const pending = countInvitations
      ? await tx.invitation.count({ where: { organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } })
      : 0;
    if (members + pending >= sub.plan.maxMembers) throw new AppError(409, 'MEMBER_LIMIT_REACHED', { limit: sub.plan.maxMembers });
  }

  /** Serializes membership changes in one workspace, so seat and last-owner checks cannot race. */
  private async lockOrg(tx: Tx, id: string): Promise<{ name: string }> {
    const [org] = await tx.$queryRaw<{ name: string }[]>(Prisma.sql`SELECT name FROM organizations WHERE id = ${id}::uuid AND deleted_at IS NULL FOR UPDATE`);
    if (!org) throw new AppError(404, 'NOT_FOUND');
    return org;
  }

  private async member(tx: Tx, id: string) {
    const member = await tx.organizationMember.findUnique({ where: { id }, include: { role: { include: { permissions: true } }, user: { select: { name: true } } } });
    if (!member) throw new AppError(404, 'NOT_FOUND');
    return member;
  }

  private role(tx: Tx, key: RoleKey) {
    return tx.role.findFirstOrThrow({ where: { key, organizationId: null } });
  }

  private async openInvitation(tx: Tx, token: string) {
    const invitation = await tx.invitation.findUnique({ where: { tokenHash: sha256(token) }, include: { organization: true, role: true } });
    if (!invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt <= new Date() || invitation.organization.deletedAt) {
      throw new AppError(400, 'TOKEN_INVALID');
    }
    return invitation;
  }
}
