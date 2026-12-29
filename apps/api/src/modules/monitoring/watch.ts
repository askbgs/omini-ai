import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { BACKUP_SETTING, INCIDENTS, type BackupState, type IncidentKind } from '@omniai/shared';
import type { Env } from '@omniai/shared/server';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { Database, ENV, LOGGER, REDIS } from '../../common/infra.module.js';
import { Metrics } from '../../common/metrics.js';
import { MailService } from '../mail/mail.service.js';
import { PlatformService } from '../platform/platform.service.js';

type Detail = Record<string, string | number>;
/** Trouble (with its details), all well, or not looked at this time. */
type Verdict = Detail | false | null;
/** One bad minute is no incident. What does not go away by itself is reported at once. */
const PATIENCE: Record<IncidentKind, number> = { queues: 2, api: 1, ai: 1, ledger: 1, backup: 1, connections: 3 };

/**
 * Looks once a minute whether everything works, and tells the administrators when something begins and when it is over.
 * It lives in the API, because a worker that has stopped cannot report itself. If the API or the database is gone, only
 * something outside notices: see "Watching from outside" in docs/OPERATIONS.md.
 */
@Injectable()
export class Watch implements OnModuleInit, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private readonly born = Date.now();
  constructor(
    private readonly db: Database, private readonly metrics: Metrics, private readonly platform: PlatformService, private readonly mail: MailService,
    @Inject(REDIS) private readonly redis: Redis, @Inject(ENV) private readonly env: Env, @Inject(LOGGER) private readonly logger: Logger,
  ) {}
  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return; // tests call look() themselves
    this.timer = setInterval(() => void this.tick(), 60_000).unref();
  }
  onApplicationShutdown() { clearInterval(this.timer); }

  private async tick() {
    try { if (await this.redis.set('watch:turn', '1', 'EX', 50, 'NX')) await this.look(); } // one of several copies is enough
    catch (e) { this.logger.warn({ err: (e as Error).message }, 'the watch could not look'); }
  }

  async look() {
    const checks: Record<IncidentKind, () => Promise<Verdict>> = { queues: () => this.queues(), api: () => this.api(), ai: () => this.ai(), ledger: () => this.ledger(), backup: () => this.backup(), connections: () => this.connections() };
    for (const what of INCIDENTS) {
      try { const v = await checks[what](); if (v !== null) await this.judge(what, v); }
      catch (e) { this.logger.warn({ what, err: (e as Error).message }, 'a check could not be made'); }
    }
    await this.newErrors();
  }

  private async judge(what: IncidentKind, bad: Detail | false) {
    const open = await this.db.system.incident.findFirst({ where: { what, closedAt: null } });
    if (!!bad === !!open) { await this.redis.del(`watch:${what}`); return; }
    const times = await this.redis.incr(`watch:${what}`);
    await this.redis.expire(`watch:${what}`, 600);
    if (times < (bad ? PATIENCE[what] : 2)) return;
    await this.redis.del(`watch:${what}`);
    if (bad) {
      const made = await this.db.system.incident.createMany({ data: { what, detail: bad }, skipDuplicates: true });
      if (!made.count) return;
      this.logger.warn({ what, ...bad }, 'incident begins');
      await this.tell('health.open', { ...bad, what }, what);
    } else {
      const { count } = await this.db.system.incident.updateMany({ where: { id: open!.id, closedAt: null }, data: { closedAt: new Date() } });
      if (count) { this.logger.info({ what }, 'incident is over'); await this.tell('health.closed', { what }); }
    }
  }
  private async tell(type: string, params: Detail, mail?: IncidentKind) {
    const people = await this.db.system.user.findMany({ where: { platformRole: 'ADMIN', suspendedAt: null } });
    await this.db.system.notification.createMany({ data: people.map((u) => ({ userId: u.id, type, params: { ...params, href: type === 'errors.new' ? '/admin/errors' : '/admin/health' } })) });
    if (mail) for (const u of people) await this.mail.send({ template: 'health', to: u.email, locale: u.locale as 'en', vars: { what: mail, url: `${this.env.APP_URL}/admin/health` } }, `health-${mail}-${u.id}-${Math.floor(Date.now() / 600_000)}`, 'watch').catch(() => undefined);
  }

  // --- The checks ---

  private async queues(): Promise<Verdict> {
    const still = (await this.platform.queueHealth()).filter((q) => !q.ok);
    return still.length ? { names: still.map((q) => q.name).join(', '), count: still.length } : false;
  }
  private async api(): Promise<Verdict> {
    const { requests, failed } = await this.metrics.lately();
    return failed >= 10 && failed / requests >= 0.05 ? { failed, percent: Math.round((failed * 100) / requests) } : false;
  }
  /** The AI service, not the wishes of one customer: refused or empty requests do not count. */
  private async ai(): Promise<Verdict> {
    const [row] = await this.db.system.$queryRaw<{ n: bigint; bad: bigint; code: string | null }[]>`
      SELECT count(*) AS n, count(*) FILTER (WHERE status = 'FAILED') AS bad, mode() WITHIN GROUP (ORDER BY error_code) FILTER (WHERE status = 'FAILED') AS code
      FROM usage_records WHERE created_at > now() - interval '20 minutes'`;
    const n = Number(row!.n), bad = Number(row!.bad);
    return bad >= 5 && bad / n >= 0.5 ? { failed: bad, percent: Math.round((bad * 100) / n), code: row!.code ?? '' } : false;
  }
  /** Every wallet has to equal the sum of its entries. Once an hour, for wallets that moved. Whole table once a day. */
  private async ledger(): Promise<Verdict> {
    if (!(await this.redis.set('watch:ledger-hour', '1', 'EX', 3500, 'NX'))) return null;
    const all = await this.redis.set('watch:ledger-day', '1', 'EX', 86_000, 'NX');
    const wrong = await this.platform.wrongWallets(all ? null : new Date(Date.now() - 2 * 3_600_000));
    // An hourly look sees only a part, so it can find trouble but not end it.
    return wrong ? { count: wrong } : all ? false : null;
  }
  private async backup(): Promise<Verdict> {
    if (!this.env.S3_BUCKET) return null; // the overview asks for storage
    const row = await this.db.system.systemSetting.findUnique({ where: { key: BACKUP_SETTING } }), last = (row?.value as BackupState | undefined)?.items[0];
    if (!last && Date.now() - this.born < 3_600_000) return null; // a new installation makes its first one within the hour
    const hours = last ? Math.floor((Date.now() - new Date(last.at).getTime()) / 3_600_000) : 0;
    return !last || hours >= 26 ? { hours } : false;
  }
  private async connections(): Promise<Verdict> {
    const { connections, maxConnections } = await this.platform.connections(), percent = Math.round((connections * 100) / maxConnections);
    return percent >= 80 ? { percent } : false;
  }

  /** New kinds of errors, together and at most four times an hour. Browsers are left out: extensions and old phones make a lot of noise. */
  private async newErrors() {
    const fresh = await this.db.system.errorGroup.findMany({ where: { notifiedAt: null, resolvedAt: null, service: { not: 'browser' } }, select: { id: true }, take: 500 });
    if (!fresh.length || !(await this.redis.set('watch:errors', '1', 'EX', 900, 'NX'))) return;
    await this.db.system.errorGroup.updateMany({ where: { id: { in: fresh.map((e) => e.id) } }, data: { notifiedAt: new Date() } });
    await this.tell('errors.new', { count: fresh.length });
  }
}
