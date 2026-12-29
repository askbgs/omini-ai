import { Inject, Injectable, type BeforeApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import type { Reminder } from '@omniai/database';
import { nextReminder, nextRoutine, toWall, type ErrorCode, type Permission, type RoleKey, type RoutineSchedule, type RunItem } from '@omniai/shared';
import { QUEUES, type AssistantJob } from '@omniai/shared/server';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, LOGGER, REDIS } from '../../common/infra.module.js';
import { AgentRunner } from '../agents/agent-runner.js';
import { Switchboard } from '../platform/switchboard.js';
import { MailService } from '../mail/mail.service.js';
import { AssistantService } from './assistant.service.js';

const BATCH = 200;
/** After so many failures in a row a scheduled task is switched off, so it cannot fail for ever unseen. */
const MAX_FAILURES = 5;

/** Rings reminders and starts scheduled tasks. What is due is claimed in the database first, so it happens once, however many processes look. */
@Injectable()
export class AssistantClock implements OnModuleInit, BeforeApplicationShutdown {
  private readonly queue: Queue<AssistantJob>;
  private worker?: Worker<AssistantJob>;
  private workerRedis?: Redis;

  constructor(private readonly db: Database, private readonly assistant: AssistantService, private readonly runner: AgentRunner, private readonly mail: MailService, private readonly switches: Switchboard, @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger) {
    this.queue = new Queue(QUEUES.assistant, { connection: redis, defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 20_000 }, removeOnComplete: true, removeOnFail: true } });
  }
  onModuleInit() {
    this.workerRedis = this.redis.duplicate({ maxRetriesPerRequest: null }).on('error', () => undefined);
    this.worker = new Worker(QUEUES.assistant, async (job) => { if ('routineId' in job.data) await this.perform(job.data.organizationId as string, job.data.routineId as string, job.attemptsMade + 1 >= (job.opts.attempts ?? 1)); else await this.sweep(); }, { connection: this.workerRedis, concurrency: 10, lockDuration: 60_000 });
    this.worker.on('failed', (job, error) => this.logger.warn({ job: job?.name, attempt: job?.attemptsMade, err: error.message }, 'assistant job failed'));
    this.worker.on('error', () => undefined); // the main connection already logs outages
    void this.queue.upsertJobScheduler('sweep', { every: 60_000 }, { name: 'sweep', data: {} }).catch((e: Error) => this.logger.error({ err: e.message }, 'could not schedule the reminders'));
  }
  async beforeApplicationShutdown() {
    await Promise.race([this.worker?.close().catch(() => undefined), new Promise((r) => setTimeout(r, 20_000).unref())]);
    this.workerRedis?.disconnect();
    await this.queue.close().catch(() => undefined);
  }

  async sweep(now = new Date()) {
    while ((await this.ring(now)) === BATCH);
    while ((await this.due(now)) === BATCH);
  }

  private async ring(now: Date): Promise<number> {
    const rung = await this.db.system.$transaction(async (tx) => {
      const ids = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM reminders WHERE is_active AND remind_at <= ${now} ORDER BY remind_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`;
      const rows = await tx.reminder.findMany({ where: { id: { in: ids.map((r) => r.id) } } }), out: { r: Reminder; zone: string; byEmail: boolean }[] = [];
      const settings = await tx.assistant.findMany({ where: { OR: rows.map((r) => ({ organizationId: r.organizationId, userId: r.userId })) } });
      for (const r of rows) {
        const own = settings.find((s) => s.organizationId === r.organizationId && s.userId === r.userId), zone = own?.timezone ?? 'Asia/Colombo';
        const next = nextReminder(r, zone, now);
        await tx.reminder.update({ where: { id: r.id }, data: { lastSentAt: now, ...(next ? { remindAt: next } : { isActive: false }) } });
        await tx.notification.create({ data: { userId: r.userId, type: 'assistant.reminder', params: { text: r.text, href: '/assistant/plan' } } });
        out.push({ r, zone, byEmail: own?.remindByEmail ?? false });
      }
      return out;
    }, { timeout: 30_000 });
    for (const { r, zone, byEmail } of rung) if (byEmail) await this.write(r.userId, `⏰ ${r.text}`, `${r.text}\n${toWall(r.remindAt, zone).replace('T', ' ')}`, '/assistant/plan', `reminder-${r.id}-${r.remindAt.getTime()}`);
    return rung.length;
  }
  private async due(now: Date): Promise<number> {
    const claimed = await this.db.system.$transaction(async (tx) => {
      const ids = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM assistant_routines WHERE is_active AND next_run_at <= ${now} ORDER BY next_run_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`;
      const rows = await tx.assistantRoutine.findMany({ where: { id: { in: ids.map((r) => r.id) } } });
      const settings = await tx.assistant.findMany({ where: { OR: rows.map((r) => ({ organizationId: r.organizationId, userId: r.userId })) } });
      for (const r of rows) await tx.assistantRoutine.update({ where: { id: r.id }, data: { nextRunAt: nextRoutine(r.schedule as unknown as RoutineSchedule, settings.find((s) => s.organizationId === r.organizationId && s.userId === r.userId)?.timezone ?? 'Asia/Colombo', now) } });
      return rows;
    }, { timeout: 30_000 });
    await this.queue.addBulk(claimed.map((r) => ({ name: 'routine', data: { organizationId: r.organizationId, routineId: r.id }, opts: { jobId: `${r.id}-${r.nextRunAt!.getTime()}` } })));
    return claimed.length;
  }

  /** The person's own rights, looked up now: whoever lost them since does not run anything. */
  private async context(organizationId: string, userId: string): Promise<OrgContext | null> {
    const m = await this.db.system.organizationMember.findFirst({ where: { organizationId, userId, organization: { deletedAt: null, suspendedAt: null }, user: { suspendedAt: null } }, include: { user: true, role: { include: { permissions: true } } } });
    const permissions = m?.role.permissions.map((p) => p.permissionKey as Permission) ?? [];
    if (!m || !permissions.includes('assistant.use') || !(await this.switches.open(organizationId, 'assistant'))) return null;
    return { requestId: `routine-${userId.slice(0, 8)}-${Date.now()}`, ip: 'assistant', userAgent: null, user: m.user, sessionId: '', org: { id: organizationId, memberId: m.id, role: m.role.key as RoleKey, permissions } };
  }

  /** One scheduled task. It asks for approval like a conversation does: the run waits, and the person finds it in the notifications. */
  async perform(organizationId: string, routineId: string, last = true): Promise<void> {
    const r = await this.db.system.assistantRoutine.findFirst({ where: { id: routineId, organizationId } });
    const ctx = r && (await this.context(organizationId, r.userId));
    if (!r || !ctx) return;
    let end: RunItem | null = null, problem: ErrorCode | null = null;
    try {
      const { run } = await this.runner.start(ctx, await this.assistant.agentId(ctx), { input: r.instructions, routineId: r.id });
      await run((e) => { if (e.type === 'end') end = e.run; });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (error.code === 'AGENT_BUSY' && !last) throw error; // three things at once already: in a moment
      problem = error.code;
    }
    const done = end as RunItem | null;
    problem ??= done?.status === 'FAILED' ? (done.errorCode ?? 'INTERNAL') : null;
    const failures = problem ? r.failures + 1 : 0, off = failures >= MAX_FAILURES, href = done ? `/assistant?thread=${done.threadId}` : '/assistant/routines';
    await this.db.system.assistantRoutine.updateMany({ where: { id: r.id }, data: { failures, errorCode: problem, ...(off && { isActive: false }) } });
    if (done?.status === 'STOPPED') return;
    const type = off ? 'assistant.routineOff' : problem ? 'assistant.routineFailed' : done?.status === 'WAITING_APPROVAL' ? 'assistant.approval' : 'assistant.routineDone';
    await this.db.system.notification.create({ data: { userId: r.userId, type, params: { name: r.name, href } } });
    if (r.byEmail && done?.status === 'COMPLETE') await this.write(r.userId, r.name, plain(done.output), href, `routine-${done.id}`);
  }
  async now(organizationId: string, routineId: string) {
    try { await this.queue.add('routine', { organizationId, routineId }, { jobId: `${routineId}-now-${Math.floor(Date.now() / 5000)}` }); } catch (e) { throw new UnrecoverableError((e as Error).message); }
  }

  private async write(userId: string, subject: string, body: string, path: string, key: string) {
    const user = await this.db.system.user.findUnique({ where: { id: userId } });
    if (user && !user.suspendedAt) await this.mail.send({ to: user.email, locale: user.locale, template: 'assistant', vars: { subject, body, url: `${this.assistant.appUrl}${path}` } }, key, key);
  }
}

/** Mails are plain text, so the marks of Markdown go. */
export const plain = (md: string) => md.replace(/^#{1,6}\s+/gm, '').replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/^(\s*)[*-]\s+/gm, '$1• ').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)').replace(/`([^`\n]+)`/g, '$1').slice(0, 20_000);
