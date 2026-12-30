import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Prisma, type User } from '@omniai/database';
import { MILLICREDITS, platformSettingsSchema, type AdminJobs, type AdminOverview, type PlatformPublic, type AdminUsage, type AdminUser, type AdminUserDetail, type AdminWorkspaceDetail, type Locale, type Page, type PlatformRole, type PlatformSettings } from '@omniai/shared';
import { QUEUES, type Env } from '@omniai/shared/server';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { AuthedContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV, REDIS } from '../../common/infra.module.js';
import { AiService } from '../ai/ai.service.js';
import { item } from '../audit/audit-reader.service.js';
import { AuditService } from '../audit/audit.service.js';
import { SessionService } from '../auth/session.service.js';
import { TwoStepService } from '../auth/two-step.service.js';
import { MailService } from '../mail/mail.service.js';
import { OrganizationsService, ref } from '../organizations/organizations.service.js';
import { PLATFORM_KEY, Switchboard } from './switchboard.js';

const DAY = 86_400_000, PAGE = 50;
/** Longer than this in a queue means that nobody is working. Waiting on purpose (delayed jobs) does not count. */
const SLOW_SEC = 300;
const num = (v: bigint | number | null) => Number(v ?? 0), of = (m: bigint | null) => num(m) / MILLICREDITS;

/** What the people who run the platform see and do. Never the content of chats, documents or messages. */
@Injectable()
export class PlatformService implements OnApplicationShutdown {
  private readonly queues: Queue[];
  constructor(
    private readonly db: Database, private readonly audit: AuditService, private readonly sessions: SessionService, private readonly twoStep: TwoStepService, private readonly switches: Switchboard, private readonly orgs: OrganizationsService, private readonly ai: AiService, private readonly mail: MailService,
    @Inject(REDIS) private readonly redis: Redis, @Inject(ENV) private readonly env: Env,
  ) { this.queues = Object.values(QUEUES).map((name) => new Queue(name, { connection: redis })); }
  async onApplicationShutdown() { await Promise.allSettled(this.queues.map((q) => q.close())); }

  // --- Overview ---

  /** Of the seller only what belongs on the terms: no street, no phone number. */
  async open(): Promise<PlatformPublic> {
    const setting = (key: string) => this.db.system.systemSetting.findUnique({ where: { key } }), [{ registration }, row, google] = await Promise.all([this.switches.settings(), setting('billing'), setting('google')]), seller = ((row?.value ?? {}) as { seller?: Record<string, unknown> }).seller ?? {};
    const text = (k: string) => (typeof seller[k] === 'string' ? seller[k] : '');
    return { registration, google: (google?.value as { login?: boolean } | undefined)?.login === true, seller: { name: text('name'), email: text('email'), city: text('city'), country: text('country') } };
  }

  async overview(): Promise<AdminOverview> {
    const db = this.db.system, ago = (d: number) => new Date(Date.now() - d * DAY);
    const [total, new30, active, suspended, workspaces, stopped, paying, signups, tickets, transfers, payments, failures, jobs, credential, twoStepStaff, staff, priced, ways, errors, incidents] = await Promise.all([
      db.user.count(), db.user.count({ where: { createdAt: { gt: ago(30) } } }), db.session.findMany({ where: { lastSeenAt: { gt: ago(7) } }, distinct: ['userId'], select: { userId: true } }), db.user.count({ where: { suspendedAt: { not: null } } }),
      db.organization.count({ where: { deletedAt: null } }), db.organization.count({ where: { deletedAt: null, suspendedAt: { not: null } } }), db.subscription.count({ where: { gateway: { in: ['PAYHERE', 'STRIPE', 'PADDLE', 'MANUAL'] }, status: { in: ['ACTIVE', 'PAST_DUE'] } } }),
      db.$queryRaw<{ date: string; n: bigint }[]>`SELECT to_char(d, 'YYYY-MM-DD') AS date, count(u.id) AS n FROM generate_series((now() AT TIME ZONE 'Asia/Colombo')::date - 29, (now() AT TIME ZONE 'Asia/Colombo')::date, '1 day') d LEFT JOIN users u ON (u.created_at AT TIME ZONE 'Asia/Colombo')::date = d::date GROUP BY d ORDER BY d`,
      db.supportTicket.count({ where: { status: 'OPEN' } }), db.invoice.count({ where: { gateway: 'MANUAL', status: 'OPEN', claimedAt: { not: null } } }), db.payment.count({ where: { status: { in: ['REVIEW', 'CHARGEBACK'] } } }),
      this.failures(ago(1), 1000), this.queueHealth(), db.providerCredential.count(), db.user.count({ where: { platformRole: { not: 'USER' }, totpEnabledAt: { not: null } } }), db.user.count({ where: { platformRole: { not: 'USER' } } }),
      db.plan.count({ where: { key: { not: 'FREE' }, isActive: true, OR: [{ priceLkrCents: { gt: 0 } }, { priceUsdCents: { gt: 0 } }] } }), db.systemSetting.findMany({ where: { key: { in: ['billing:payhere', 'billing:stripe', 'billing:paddle', 'billing:bank'] } } }),
      db.errorGroup.count({ where: { resolvedAt: null, service: { not: 'browser' } } }), db.incident.count({ where: { closedAt: null } }),
    ]);
    return {
      users: { total, new30, active7: active.length, suspended }, workspaces: { total: workspaces, paying, suspended: stopped }, signups: signups.map((s) => ({ date: s.date, users: num(s.n) })),
      todo: { tickets, transfers, payments, errors, incidents, failed24: failures.length, quietQueues: jobs.filter((q) => !q.ok).length },
      setup: { ai: credential > 0 || !!this.env.OPENROUTER_API_KEY, email: await this.mail.enabled(), prices: priced > 0, payments: ways.some((w) => w.key !== 'billing:bank' || (w.value as { enabled?: boolean }).enabled), storage: !!this.env.S3_BUCKET, twoStep: twoStepStaff === staff },
    };
  }

  // --- People ---

  async users(q: string, filter: 'all' | 'staff' | 'suspended' | 'unconfirmed', cursor?: string): Promise<Page<AdminUser>> {
    const some = { contains: q, mode: 'insensitive' as const };
    const rows = await this.db.system.user.findMany({
      where: { ...(q && { OR: [{ email: some }, { name: some }] }), ...(filter === 'staff' && { platformRole: { not: 'USER' } }), ...(filter === 'suspended' && { suspendedAt: { not: null } }), ...(filter === 'unconfirmed' && { emailVerifiedAt: null }) },
      include: withSeen, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: PAGE + 1, ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    });
    return { items: rows.slice(0, PAGE).map(person), nextCursor: rows.length > PAGE ? rows[PAGE - 1]!.id : null };
  }
  async user(id: string): Promise<AdminUserDetail> {
    const u = await this.db.system.user.findUnique({ where: { id }, include: { ...withSeen, memberships: { where: { organization: { deletedAt: null } }, include: { organization: true, role: true }, orderBy: { createdAt: 'asc' } } } });
    if (!u) throw new AppError(404, 'NOT_FOUND');
    const [sessions, activity] = await Promise.all([this.db.system.session.count({ where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } } }), this.db.system.auditLog.findMany({ where: { actorId: id }, orderBy: { createdAt: 'desc' }, take: 10 })]);
    return { ...person(u), locale: u.locale as Locale, suspendedReason: u.suspendedReason, sessions, memberships: u.memberships.map((m) => ({ id: m.organizationId, name: m.organization.name, role: ref(m.role), roleName: m.role.name, suspended: m.organization.suspendedAt !== null })), activity: activity.map(item) };
  }
  private async other(ctx: AuthedContext, id: string): Promise<User> {
    if (id === ctx.user.id) throw new AppError(409, 'NOT_YOURSELF');
    const u = await this.db.system.user.findUnique({ where: { id } });
    if (!u) throw new AppError(404, 'NOT_FOUND');
    return u;
  }
  async suspendUser(ctx: AuthedContext, id: string, reason: string | null) {
    const u = await this.other(ctx, id);
    await this.db.system.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id, suspendedAt: reason ? null : { not: null } }, data: { suspendedAt: reason ? new Date() : null, suspendedReason: reason } });
      if (!count) return;
      if (reason) await this.sessions.revokeAll(tx, id);
      await this.audit.record(tx, ctx, reason ? 'admin.user_suspended' : 'admin.user_unsuspended', null, { email: u.email, ...(reason && { reason }) });
    });
  }
  async logoutUser(ctx: AuthedContext, id: string) { const u = await this.other(ctx, id); await this.db.system.$transaction(async (tx) => { await this.sessions.revokeAll(tx, id); await this.audit.record(tx, ctx, 'admin.user_logged_out', null, { email: u.email }); }); }
  async resetTwoStep(ctx: AuthedContext, id: string) {
    const u = await this.other(ctx, id);
    if (!u.totpEnabledAt) throw new AppError(409, 'TWO_STEP_OFF');
    await this.twoStep.off(ctx, u, 'admin.two_step_reset');
  }
  /** For somebody whose mail does not arrive. Brings the free credits, like the link in the mail. */
  async confirmUser(ctx: AuthedContext, id: string) {
    const u = await this.other(ctx, id);
    await this.db.system.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
      if (!count) return;
      await this.audit.record(tx, ctx, 'admin.user_confirmed', null, { email: u.email });
      await this.orgs.grantSignupCredits(tx, { ...ctx, user: u }, id);
    });
  }
  async setStaffRole(ctx: AuthedContext, id: string, role: PlatformRole) {
    const u = await this.other(ctx, id); // so there is always one administrator left: the one who does this
    if (role !== 'USER' && (!u.emailVerifiedAt || u.suspendedAt)) throw new AppError(409, 'VALIDATION_FAILED');
    await this.db.system.$transaction(async (tx) => {
      // Two administrators could otherwise remove each other at the same moment.
      await tx.$queryRaw`SELECT 1 FROM users WHERE platform_role = 'ADMIN' ORDER BY id FOR UPDATE`;
      if ((await tx.user.findUniqueOrThrow({ where: { id: ctx.user.id } })).platformRole !== 'ADMIN') throw new AppError(403, 'FORBIDDEN');
      await tx.user.update({ where: { id }, data: { platformRole: role } });
      await tx.notification.create({ data: { userId: id, type: 'staff.changed', params: { role } } });
      await this.audit.record(tx, ctx, 'admin.staff_changed', null, { email: u.email, role });
    });
  }

  // --- Workspaces ---

  async workspace(id: string): Promise<AdminWorkspaceDetail> {
    const db = this.db.system, o = await db.organization.findFirst({ where: { id, deletedAt: null }, include: { members: { include: { user: true, role: true }, orderBy: { createdAt: 'asc' }, take: 200 } } });
    if (!o) throw new AppError(404, 'NOT_FOUND');
    const where = { organizationId: id }, recent = { ...where, createdAt: { gt: new Date(Date.now() - 30 * DAY) } };
    const [agents, activeWorkflows, documents, whatsapp, media, used, files] = await Promise.all([
      db.agent.count({ where: { ...where, ownerId: null } }), db.workflow.count({ where: { ...where, isActive: true } }), db.knowledgeDocument.count({ where }), db.whatsappConnection.count({ where: { ...where, status: { not: 'DISCONNECTED' } } }), db.mediaAsset.count({ where }),
      db.usageRecord.aggregate({ where: recent, _sum: { millicredits: true }, _count: true }), db.mediaAsset.aggregate({ where, _sum: { size: true } }),
    ]);
    return {
      id, name: o.name, createdAt: o.createdAt.toISOString(), suspendedAt: o.suspendedAt?.toISOString() ?? null, suspendedReason: o.suspendedReason, members: o.members.map((m) => ({ userId: m.userId, name: m.user.name, email: m.user.email, role: ref(m.role), roleName: m.role.name })),
      counts: { agents, activeWorkflows, documents, whatsapp, media }, storageBytes: num(files._sum.size), credits30: of(used._sum.millicredits), requests30: used._count,
    };
  }
  async suspendWorkspace(ctx: AuthedContext, id: string, reason: string | null) {
    await this.db.system.$transaction(async (tx) => {
      const { count } = await tx.organization.updateMany({ where: { id, deletedAt: null, suspendedAt: reason ? null : { not: null } }, data: { suspendedAt: reason ? new Date() : null, suspendedReason: reason } });
      if (!count) throw new AppError(404, 'NOT_FOUND');
      // The reason is for the staff. The workspace's own log only says that it happened.
      await this.audit.record(tx, ctx, reason ? 'org.suspended' : 'org.unsuspended', id);
      const owners = await tx.organizationMember.findMany({ where: { organizationId: id, role: { key: 'OWNER', organizationId: null } }, include: { organization: true } });
      await tx.notification.createMany({ data: owners.map((m) => ({ userId: m.userId, type: reason ? 'org.suspended' : 'org.unsuspended', params: { name: m.organization.name, ...(reason && { href: '/help' }) } })) });
    });
  }

  // --- Usage ---

  async usage(days: number): Promise<AdminUsage> {
    const db = this.db.system, from = new Date(Date.now() - days * DAY), cost = Prisma.sql`COALESCE(sum(cost_usd), 0)::float8 AS usd, COALESCE(sum(millicredits), 0)::bigint AS m`;
    type Sum = { usd: number; m: bigint };
    const [daily, [all], modules, models, workspaces, { creditsPerUsd }] = await Promise.all([
      db.$queryRaw<(Sum & { date: string })[]>`SELECT to_char(d, 'YYYY-MM-DD') AS date, coalesce(u.usd, 0) AS usd, coalesce(u.m, 0) AS m FROM generate_series((now() AT TIME ZONE 'Asia/Colombo')::date - ${days - 1}::int, (now() AT TIME ZONE 'Asia/Colombo')::date, '1 day') d LEFT JOIN (SELECT (created_at AT TIME ZONE 'Asia/Colombo')::date AS day, ${cost} FROM usage_records WHERE created_at >= ((now() AT TIME ZONE 'Asia/Colombo')::date - ${days - 1}::int)::timestamp AT TIME ZONE 'Asia/Colombo' GROUP BY 1) u ON u.day = d::date ORDER BY d`,
      db.$queryRaw<[Sum & { n: bigint; failed: bigint }]>`SELECT count(*) AS n, count(*) FILTER (WHERE status = 'FAILED') AS failed, ${cost} FROM usage_records WHERE created_at > ${from}`,
      db.$queryRaw<(Sum & { module: string })[]>`SELECT module, ${cost} FROM usage_records WHERE created_at > ${from} GROUP BY module ORDER BY usd DESC`,
      db.$queryRaw<(Sum & { model: string; n: bigint; failed: bigint })[]>`SELECT model, count(*) AS n, count(*) FILTER (WHERE status = 'FAILED') AS failed, ${cost} FROM usage_records WHERE created_at > ${from} GROUP BY model ORDER BY usd DESC, n DESC LIMIT 20`,
      db.$queryRaw<(Sum & { id: string; name: string })[]>`SELECT o.id, o.name, ${cost} FROM usage_records u JOIN organizations o ON o.id = u.organization_id WHERE u.created_at > ${from} GROUP BY o.id, o.name ORDER BY usd DESC LIMIT 20`,
      this.ai.settings(),
    ]);
    const sum = (r: Sum) => ({ credits: of(r.m), costUsd: r.usd });
    return {
      days: daily.map((d) => ({ date: d.date, ...sum(d) })), requests: num(all.n), failed: num(all.failed), ...sum(all), creditsPerUsd, byModule: modules.map((m) => ({ module: m.module, ...sum(m) })),
      byModel: models.map((m) => ({ model: m.model, requests: num(m.n), failed: num(m.failed), ...sum(m) })), byWorkspace: workspaces.map((w) => ({ id: w.id, name: w.name, ...sum(w) })),
    };
  }

  // --- Work in the background ---

  async jobs(): Promise<AdminJobs> {
    const time = async (f: () => Promise<unknown>) => { const t = performance.now(); try { await f(); return Math.round(performance.now() - t); } catch { return null; } };
    const [database, redis, queues, failures, connections] = await Promise.all([
      time(() => this.db.system.$queryRaw`SELECT 1`), time(() => this.redis.ping()), this.queueHealth(), this.failures(new Date(Date.now() - 7 * DAY), 100),
      this.db.system.whatsappConnection.findMany({ where: { OR: [{ status: 'ERROR' }, { lastError: { not: null } }], NOT: { status: 'DISCONNECTED' } }, take: 50 }),
    ]);
    const names = await this.names(connections.map((c) => c.organizationId));
    return { database, redis, queues, failures, connections: connections.map((c) => ({ workspace: names.get(c.organizationId) ?? '', name: c.name, status: c.status, error: c.lastError })) };
  }
  /** Any process that works through emails is the worker. */
  async workerAlive() { return (await this.queues.find((q) => q.name === QUEUES.email)!.getWorkersCount()) > 0; }
  async connections() {
    const [row] = await this.db.system.$queryRaw<{ n: bigint; max: number }[]>`SELECT count(*) AS n, current_setting('max_connections')::int AS max FROM pg_stat_activity WHERE backend_type = 'client backend'`;
    return { connections: num(row!.n), maxConnections: row!.max };
  }
  /** Wallets whose balance is not the sum of their entries. Must always be none. */
  async wrongWallets(since: Date | null): Promise<number> {
    const [row] = await this.db.system.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM credit_wallets w WHERE (${since}::timestamptz IS NULL OR w.updated_at > ${since}) AND w.balance <> (SELECT coalesce(sum(t.amount), 0) FROM credit_transactions t WHERE t.organization_id = w.organization_id)`;
    return num(row!.n);
  }
  async queueHealth(): Promise<AdminJobs['queues']> {
    return Promise.all(this.queues.filter((q) => q.name !== QUEUES.deadLetter).map(async (q) => {
      try {
        const [c, workers, [oldest]] = await Promise.all([q.getJobCounts('waiting', 'active', 'delayed'), q.getWorkersCount(), q.getJobs(['waiting'], 0, 0, true)]);
        const oldestSec = oldest ? Math.round((Date.now() - oldest.timestamp - (oldest.opts.delay ?? 0)) / 1000) : null;
        return { name: q.name, waiting: c.waiting ?? 0, active: c.active ?? 0, delayed: c.delayed ?? 0, workers, oldestSec, ok: workers > 0 && (oldestSec ?? 0) < SLOW_SEC };
      } catch { return { name: q.name, waiting: 0, active: 0, delayed: 0, workers: 0, oldestSec: null, ok: false }; }
    }));
  }
  /** What went wrong, from every module. Codes only: what people typed or uploaded stays theirs. */
  private async failures(since: Date, take: number): Promise<AdminJobs['failures']> {
    const db = this.db.system, recent = { gt: since }, order = { orderBy: { updatedAt: 'desc' as const }, take };
    const [documents, media, runs, agents, chats, events, dead] = await Promise.all([
      db.knowledgeDocument.findMany({ where: { status: 'FAILED', updatedAt: recent }, select: { organizationId: true, errorCode: true, updatedAt: true }, ...order }), db.mediaGeneration.findMany({ where: { status: 'FAILED', updatedAt: recent }, select: { organizationId: true, errorCode: true, updatedAt: true, modelName: true }, ...order }),
      db.workflowRun.findMany({ where: { status: 'FAILED', updatedAt: recent }, select: { organizationId: true, errorCode: true, updatedAt: true, workflow: { select: { name: true } } }, ...order }), db.agentExecution.findMany({ where: { status: 'FAILED', updatedAt: recent }, select: { organizationId: true, errorCode: true, updatedAt: true, modelName: true }, ...order }),
      db.usageRecord.findMany({ where: { status: 'FAILED', module: 'chat', createdAt: recent }, select: { organizationId: true, errorCode: true, createdAt: true, model: true }, orderBy: { createdAt: 'desc' }, take }), db.billingEvent.findMany({ where: { processedAt: null, attempts: { gte: 3 }, createdAt: recent }, take }),
      this.queues.find((q) => q.name === QUEUES.deadLetter)!.getJobs(['waiting'], 0, take - 1, false).catch(() => []),
    ]);
    const all = [
      ...documents.map((x) => ({ area: 'knowledge', org: x.organizationId, code: x.errorCode, detail: null, at: x.updatedAt })), ...media.map((x) => ({ area: 'media', org: x.organizationId, code: x.errorCode, detail: x.modelName, at: x.updatedAt })),
      ...runs.map((x) => ({ area: 'workflow', org: x.organizationId, code: x.errorCode, detail: x.workflow.name, at: x.updatedAt })), ...agents.map((x) => ({ area: 'agent', org: x.organizationId, code: x.errorCode, detail: x.modelName, at: x.updatedAt })),
      ...chats.map((x) => ({ area: 'chat', org: x.organizationId, code: x.errorCode, detail: x.model, at: x.createdAt })), ...events.map((x) => ({ area: 'billing', org: null, code: null, detail: `${x.gateway}: ${x.error ?? ''}`, at: x.createdAt })),
      ...dead.map((j) => j.data as { queue: string; reason: string; failedAt: string }).filter((d) => new Date(d.failedAt) > since).map((d) => ({ area: d.queue, org: null, code: null, detail: d.reason.slice(0, 300), at: new Date(d.failedAt) })),
    ].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, take);
    const names = await this.names(all.flatMap((x) => x.org ?? []));
    return all.map(({ org, at, ...x }) => ({ ...x, workspace: org ? (names.get(org) ?? null) : null, at: at.toISOString() }));
  }
  private async names(ids: string[]) { return new Map((await this.db.system.organization.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } })).map((o) => [o.id, o.name])); }

  // --- Switches ---

  async saveSettings(ctx: AuthedContext, input: PlatformSettings) {
    // Nobody locks the door from the outside: whoever asks for it has done it.
    if (input.staffTwoStep && !ctx.user.totpEnabledAt) throw new AppError(409, 'TWO_STEP_FIRST');
    const before = await this.settings(), value = platformSettingsSchema.parse(input);
    await this.db.system.$transaction(async (tx) => {
      await tx.systemSetting.upsert({ where: { key: PLATFORM_KEY }, create: { key: PLATFORM_KEY, value }, update: { value } });
      const changed = (Object.keys(value) as (keyof PlatformSettings)[]).filter((k) => JSON.stringify(value[k]) !== JSON.stringify(before[k]));
      if (changed.length) await this.audit.record(tx, ctx, 'admin.platform_changed', null, { change: changed.map((k) => `${k}: ${JSON.stringify(value[k])}`).join(', ').slice(0, 1000) });
    });
    this.switches.forget();
  }
  async settings(): Promise<PlatformSettings> { this.switches.forget(); return this.switches.settings(); }
}

const withSeen = { sessions: { orderBy: { lastSeenAt: 'desc' as const }, take: 1, select: { lastSeenAt: true } }, _count: { select: { memberships: true } } } as const;
const person = (u: User & { sessions: { lastSeenAt: Date }[]; _count: { memberships: number } }): AdminUser => ({
  id: u.id, name: u.name, email: u.email, role: u.platformRole, confirmed: u.emailVerifiedAt !== null, suspended: u.suspendedAt !== null, twoStep: u.totpEnabledAt !== null, createdAt: u.createdAt.toISOString(), lastSeenAt: u.sessions[0]?.lastSeenAt.toISOString() ?? null, workspaces: u._count.memberships,
});
