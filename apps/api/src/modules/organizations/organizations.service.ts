import { Injectable } from '@nestjs/common';
import { Prisma, type Tx } from '@omniai/database';
import { addMonth, type InvitationItem, InvitationPreview, Locale, MemberItem, RoleKey } from '@omniai/shared';
import { randomToken, sha256, type Env } from '@omniai/shared/server';
import { Inject } from '@nestjs/common';
import type { AuthedContext, OrgContext, RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { CreditsService } from '@omniai/database';
import { MailService } from '../mail/mail.service.js';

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
      where: { userId, role: { key: 'OWNER' } },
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
        select: { id: true, createdAt: true, role: { select: { key: true } }, user: { select: { id: true, name: true, email: true } } },
      });
      return rows.map((m) => ({
        id: m.id, userId: m.user.id, name: m.user.name, email: m.user.email, role: m.role.key as RoleKey, joinedAt: m.createdAt.toISOString(),
      }));
    });
  }

  invitations(ctx: OrgContext): Promise<InvitationItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const rows = await tx.invitation.findMany({
        where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, email: true, expiresAt: true, role: { select: { key: true } } },
      });
      return rows.map((i) => ({ id: i.id, email: i.email, role: i.role.key as RoleKey, expiresAt: i.expiresAt.toISOString() }));
    });
  }

  async invite(ctx: OrgContext, email: string, role: RoleKey) {
    this.assertCanAssign(ctx, role);
    const token = randomToken();
    const { invitation, organization } = await this.db.tenant(ctx.org.id, async (tx) => {
      const organization = await this.lockOrg(tx, ctx.org.id);
      if (await tx.organizationMember.findFirst({ where: { user: { email } }, select: { id: true } })) throw new AppError(409, 'ALREADY_MEMBER');
      const open = await tx.invitation.findFirst({ where: { email, acceptedAt: null, revokedAt: null } });
      if (open && open.expiresAt > new Date()) throw new AppError(409, 'ALREADY_INVITED');
      if (open) await tx.invitation.update({ where: { id: open.id }, data: { revokedAt: new Date() } });
      await this.assertSeatFree(tx, ctx.org.id, true);
      const invitation = await tx.invitation.create({
        data: {
          organizationId: ctx.org.id, email, roleId: (await this.role(tx, role)).id, invitedById: ctx.user.id,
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
    return { organizationName: invitation.organization.name, email: invitation.email, role: invitation.role.key as RoleKey };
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

  async changeRole(ctx: OrgContext, memberId: string, role: RoleKey) {
    this.assertCanAssign(ctx, role);
    await this.db.tenant(ctx.org.id, async (tx) => {
      await this.lockOrg(tx, ctx.org.id);
      const member = await this.member(tx, memberId);
      this.assertCanAssign(ctx, member.role.key as RoleKey);
      if (member.role.key === 'OWNER' && role !== 'OWNER') await this.assertNotLastOwner(tx);
      await tx.organizationMember.update({ where: { id: memberId }, data: { roleId: (await this.role(tx, role)).id } });
      await this.audit.record(tx, ctx, 'member.role_changed', ctx.org.id, { name: member.user.name, role });
    });
  }

  async removeMember(ctx: OrgContext, memberId: string) {
    const self = memberId === ctx.org.memberId;
    if (!self && !ctx.org.permissions.includes('members.manage')) throw new AppError(403, 'FORBIDDEN');
    await this.db.tenant(ctx.org.id, async (tx) => {
      await this.lockOrg(tx, ctx.org.id);
      const member = await this.member(tx, memberId);
      if (!self) this.assertCanAssign(ctx, member.role.key as RoleKey);
      if (member.role.key === 'OWNER') await this.assertNotLastOwner(tx);
      await tx.organizationMember.delete({ where: { id: memberId } });
      await this.audit.record(tx, ctx, self ? 'member.left' : 'member.removed', ctx.org.id, { name: member.user.name });
    });
  }

  /** Only an owner may create, change or remove an owner. */
  private assertCanAssign(ctx: OrgContext, role: RoleKey) {
    if (role === 'OWNER' && ctx.org.role !== 'OWNER') throw new AppError(403, 'FORBIDDEN');
  }

  private async assertNotLastOwner(tx: Tx) {
    if ((await tx.organizationMember.count({ where: { role: { key: 'OWNER' } } })) <= 1) throw new AppError(409, 'LAST_OWNER');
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
    const member = await tx.organizationMember.findUnique({ where: { id }, select: { role: { select: { key: true } }, user: { select: { name: true } } } });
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
