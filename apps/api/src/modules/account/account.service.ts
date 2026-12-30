import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type Tx } from '@omniai/database';
import type { DeleteAccountPreview } from '@omniai/shared';
import { sha256 } from '@omniai/shared/server';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { AuthedContext, OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, LOGGER, REDIS } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthService } from '../auth/auth.service.js';
import { SessionService } from '../auth/session.service.js';
import { TwoStepService } from '../auth/two-step.service.js';
import { BillingService } from '../billing/billing.service.js';
import { AccountsService } from '../integrations/accounts.service.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { MailService } from '../mail/mail.service.js';
import { ConnectionsService } from '../whatsapp/connections.service.js';

/**
 * What stays of a deleted workspace: bookkeeping that the law asks for or that cannot be changed, without names. Every other table
 * with an `organization_id` is emptied, new ones too, because they are looked up in the database.
 */
export const KEPT = ['audit_logs', 'credit_reservations', 'credit_transactions', 'credit_wallets', 'gateway_cancellations', 'invoices', 'payments', 'subscriptions', 'usage_records'];
type Fate = { id: string; name: string; fate: 'delete' | 'leave' | 'blocked'; plan: string | null };

/**
 * Deleting one's own account. First one transaction that closes it: from then on nobody can log in, and the address is free. Then the
 * rest: outside connections, agreements, content, files. That can fail halfway, so it is tried again until the account is gone.
 */
@Injectable()
export class AccountService {
  constructor(
    private readonly db: Database, private readonly audit: AuditService, private readonly auth: AuthService, private readonly sessions: SessionService, private readonly twoStep: TwoStepService, private readonly mail: MailService,
    private readonly billing: BillingService, private readonly whatsapp: ConnectionsService, private readonly integrations: IntegrationsService, private readonly accounts: AccountsService,
    @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** Alone in a workspace: it goes, too. As its only owner with others inside: first somebody else has to take it over. */
  private async fates(tx: Tx, userId: string): Promise<Fate[]> {
    const mine = await tx.organizationMember.findMany({
      where: { userId, organization: { deletedAt: null } }, orderBy: { createdAt: 'asc' },
      include: { role: true, organization: { include: { subscription: { include: { plan: true } }, members: { where: { userId: { not: userId } }, include: { role: true } } } } },
    });
    const owns = (r: { key: string | null; organizationId: string | null }) => r.key === 'OWNER' && !r.organizationId;
    return mine.map(({ organization: o, role }) => {
      const fate = !o.members.length ? 'delete' : owns(role) && !o.members.some((m) => owns(m.role)) ? 'blocked' : 'leave', s = o.subscription;
      return { id: o.id, name: o.name, fate, plan: fate === 'delete' && s?.gateway && s.gateway !== 'GIFT' ? s.plan.key : null };
    });
  }
  async preview(ctx: AuthedContext): Promise<DeleteAccountPreview> {
    return { workspaces: (await this.fates(this.db.system as unknown as Tx, ctx.user.id)) as DeleteAccountPreview['workspaces'], twoStep: ctx.user.totpEnabledAt !== null };
  }

  async remove(ctx: AuthedContext, { password, code }: { password: string; code: string }) {
    const { user } = ctx;
    await this.auth.assertPassword(ctx, password);
    if (user.totpEnabledAt) await this.twoStep.prove(ctx, code);
    await this.db.system.$transaction(async (tx) => {
      if (user.platformRole === 'ADMIN') {
        await tx.$queryRaw`SELECT 1 FROM users WHERE platform_role = 'ADMIN' ORDER BY id FOR UPDATE`;
        if (!(await tx.user.count({ where: { platformRole: 'ADMIN', suspendedAt: null, id: { not: user.id } } }))) throw new AppError(409, 'LAST_ADMIN');
      }
      // Nobody can join or leave while it is decided what happens to a workspace.
      await tx.$queryRaw`SELECT 1 FROM organizations WHERE id IN (SELECT organization_id FROM organization_members WHERE user_id = ${user.id}::uuid) ORDER BY id FOR UPDATE`;
      const all = await this.fates(tx, user.id), blocked = all.filter((f) => f.fate === 'blocked');
      if (blocked.length) throw new AppError(409, 'ACCOUNT_OWNER', blocked.map((b) => ({ field: 'workspace', message: b.name })));
      const { count } = await tx.user.updateMany({ where: { id: user.id, deletedAt: null }, data: { deletedAt: new Date(), suspendedAt: new Date(), email: `${user.id}@deleted.invalid`, name: '–', googleId: null, chatInstructions: null, platformRole: 'USER' } });
      if (!count) return;
      if (user.signupCreditsGrantedAt) await tx.formerAccount.upsert({ where: { emailHash: fingerprint(user.email) }, create: { emailHash: fingerprint(user.email) }, update: { deletedAt: new Date() } });
      await this.sessions.revokeAll(tx, user.id);
      await tx.verificationToken.deleteMany({ where: { userId: user.id } });
      await tx.organization.updateMany({ where: { id: { in: all.filter((f) => f.fate === 'delete').map((f) => f.id) } }, data: { deletedAt: new Date(), name: '–' } });
      for (const f of all) if (f.fate === 'leave') await this.audit.record(tx, ctx, 'member.left', f.id, { name: user.name });
      await this.audit.record(tx, ctx, 'user.deleted', null);
      await this.forget(tx, user, all.map((f) => f.id));
    }, { timeout: 60_000 });
    await this.mail.send({ to: user.email, locale: user.locale, template: 'accountDeleted', vars: { name: user.name, url: this.auth.home() } }, `deleted-${user.id}`, ctx.requestId);
    void this.purge(user.id).catch((e: unknown) => this.logger.error({ err: e, account: user.id }, 'account could not be removed completely, tried again soon'));
  }

  /** The log keeps what happened, without who it was. */
  private async forget(tx: Tx, user: { id: string; email: string; name: string }, orgs: string[]) {
    const within = orgs.length ? Prisma.sql`organization_id IN (${Prisma.join(orgs.map((o) => Prisma.sql`${o}::uuid`))})` : Prisma.sql`false`;
    await tx.$executeRaw`UPDATE audit_logs SET
        actor_name = CASE WHEN actor_id = ${user.id}::uuid THEN NULL ELSE actor_name END, ip_address = CASE WHEN actor_id = ${user.id}::uuid THEN NULL ELSE ip_address END,
        metadata = coalesce((SELECT jsonb_object_agg(k, CASE WHEN v #>> '{}' = ${user.email} OR ((actor_id = ${user.id}::uuid OR ${within}) AND v #>> '{}' = ${user.name}) OR (actor_id = ${user.id}::uuid AND k IN ('device', 'ip')) THEN '"…"'::jsonb ELSE v END) FROM jsonb_each(metadata) AS e(k, v)), '{}')
      WHERE actor_id = ${user.id}::uuid OR EXISTS (SELECT 1 FROM jsonb_each_text(metadata) AS e(k, v) WHERE v = ${user.email} OR (${within} AND v = ${user.name}))`;
  }

  /** Accounts whose removal was interrupted. */
  async sweep() {
    for (const { id } of await this.db.system.user.findMany({ where: { deletedAt: { lt: new Date(Date.now() - 60_000) } }, select: { id: true }, take: 50 })) await this.purge(id).catch((e: unknown) => this.logger.error({ err: e, account: id }, 'account could not be removed completely, tried again soon'));
  }

  async purge(userId: string) {
    const lock = `account:purge:${userId}`;
    if (!(await this.redis.set(lock, '1', 'EX', 600, 'NX'))) return;
    try {
      const db = this.db.system, user = await db.user.findFirst({ where: { id: userId, deletedAt: { not: null } } });
      if (!user) return;
      const places = await db.organizationMember.findMany({ where: { userId }, include: { organization: true } });
      for (const m of places) {
        const orgId = m.organizationId, as: OrgContext = { requestId: `delete-${userId}`, ip: '', userAgent: null, user, sessionId: '', org: { id: orgId, memberId: m.id, role: 'OWNER', permissions: [] } };
        // The other side is told as well as possible. If it does not answer, our keys are deleted all the same.
        const tell = async (what: string, work: () => Promise<unknown>) => { await work().catch((e: Error) => this.logger.warn({ account: userId, what, err: e.message }, 'an outside service was not told about a deleted account')); };
        for (const c of await db.personalConnection.findMany({ where: { organizationId: orgId, userId }, select: { id: true } })) await tell('personal connection', () => this.accounts.remove(as, c.id));
        if (!m.organization.deletedAt) continue;
        await this.billing.closeWorkspace(orgId);
        for (const c of await db.whatsappConnection.findMany({ where: { organizationId: orgId }, select: { id: true } })) await tell('whatsapp', () => this.whatsapp.disconnect(as, c.id, true));
        for (const c of await db.integrationConnection.findMany({ where: { organizationId: orgId }, select: { id: true } })) await tell('integration', () => this.integrations.remove(as, c.id));
        await this.empty(orgId);
      }
      // Takes along everything that belongs to the person in the workspaces of others: chats, pictures, tasks, private agents.
      await db.$transaction((tx) => tx.user.delete({ where: { id: userId } }), { timeout: 300_000 });
      this.logger.info({ account: userId, workspaces: places.length }, 'account removed');
    } finally { await this.redis.del(lock).catch(() => undefined); }
  }
  private async empty(orgId: string) {
    await this.db.system.$transaction(async (tx) => {
      const tables = (await tx.$queryRaw<{ t: string }[]>`SELECT c.table_name::text AS t FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name) WHERE c.table_schema = 'public' AND x.table_type = 'BASE TABLE' AND c.column_name = 'organization_id' ORDER BY 1`).map((r) => r.t);
      // Roles last: members and invitations point to them.
      const order = [...tables.filter((t) => !KEPT.includes(t) && t !== 'roles'), 'roles'];
      for (const t of order) await tx.$executeRawUnsafe(`DELETE FROM "${t}" WHERE organization_id = $1::uuid`, orgId);
    }, { timeout: 300_000 });
  }
}

export const fingerprint = (email: string) => sha256(`former:${email.trim().toLowerCase()}`);
