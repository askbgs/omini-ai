import { Inject, Injectable } from '@nestjs/common';
import type { ErrorGroup } from '@omniai/database';
import { BACKUP_SETTING, type AdminHealth, type BackupState, type ErrorItem, type IncidentKind } from '@omniai/shared';
import type { Env } from '@omniai/shared/server';
import type { Redis } from 'ioredis';
import { AppError } from '../../common/errors.js';
import { Database, ENV, REDIS } from '../../common/infra.module.js';
import { add, Metrics, within, type Tally } from '../../common/metrics.js';
import { PlatformService } from '../platform/platform.service.js';

const n = (v: unknown) => Number(v ?? 0), orNull = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v)));
const soon = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), 3000).unref())]);

@Injectable()
export class MonitoringService {
  constructor(private readonly db: Database, private readonly metrics: Metrics, private readonly platform: PlatformService, @Inject(REDIS) private readonly redis: Redis, @Inject(ENV) private readonly env: Env) {}

  /** For a watch from outside: does the whole chain answer? Says nothing about what is wrong. */
  async status(): Promise<boolean> {
    try { const [, , worker] = await Promise.all([soon(this.db.system.$queryRaw`SELECT 1`), soon(this.redis.ping()), soon(this.platform.workerAlive())]); return worker; } catch { return false; }
  }

  async health(): Promise<AdminHealth> {
    const db = this.db.system, day = new Date(Date.now() - 86_400_000);
    const [hours, incidents, backups, ai, [runs], sizes, tables, connections] = await Promise.all([
      this.metrics.hours(24), db.incident.findMany({ orderBy: [{ closedAt: { sort: 'desc', nulls: 'first' } }], take: 10 }), db.systemSetting.findUnique({ where: { key: BACKUP_SETTING } }),
      db.$queryRaw<{ model: string; n: bigint; bad: bigint; first: number | null; p95: number }[]>`SELECT model, count(*) AS n, count(*) FILTER (WHERE status = 'FAILED') AS bad, percentile_disc(0.5) WITHIN GROUP (ORDER BY first_token_ms) AS first, percentile_disc(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95 FROM usage_records WHERE created_at > ${day} GROUP BY model ORDER BY n DESC LIMIT 12`,
      db.$queryRaw<{ n: bigint; bad: bigint; p50: number | null; p95: number | null }[]>`SELECT count(*) AS n, count(*) FILTER (WHERE status = 'FAILED') AS bad, percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM finished_at - created_at)) AS p50, percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM finished_at - created_at)) AS p95 FROM workflow_runs WHERE created_at > ${day}`,
      db.$queryRaw<{ bytes: bigint }[]>`SELECT pg_database_size(current_database()) AS bytes`,
      db.$queryRaw<{ name: string; bytes: bigint }[]>`SELECT c.relname AS name, pg_total_relation_size(c.oid) AS bytes FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE c.relkind = 'r' AND s.nspname = 'public' ORDER BY 2 DESC LIMIT 6`,
      this.platform.connections(),
    ]);
    const total = hours.map((h) => h.total).reduce(add), routes = new Map<string, Tally>();
    for (const h of hours) for (const [r, t] of h.routes) routes.set(r, routes.has(r) ? add(routes.get(r)!, t) : t);
    const state = backups?.value as unknown as BackupState | undefined;
    return {
      version: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? null, storage: !!this.env.S3_BUCKET, backup: state?.items[0] ?? null, backupError: state?.error ?? null,
      incidents: incidents.map((i) => ({ id: i.id, what: i.what as IncidentKind, detail: i.detail as Record<string, string>, openedAt: i.openedAt.toISOString(), closedAt: i.closedAt?.toISOString() ?? null })),
      api: {
        requests: total.requests, failed: total.failed, p50: within(total, 0.5), p95: within(total, 0.95), hours: hours.map((h) => ({ at: h.at, requests: h.total.requests, failed: h.total.failed, p95: within(h.total, 0.95) })),
        slowest: [...routes].flatMap(([route, t]) => { const p95 = within(t, 0.95); return p95 === null ? [] : [{ route, requests: t.requests, failed: t.failed, p95 }]; }).sort((a, b) => b.p95 - a.p95 || b.requests - a.requests).slice(0, 8),
      },
      ai: ai.map((a) => ({ model: a.model, requests: n(a.n), failed: n(a.bad), firstWordMs: orNull(a.first), p95Ms: n(a.p95) })),
      workflows: { runs: n(runs!.n), failed: n(runs!.bad), p50Sec: orNull(runs!.p50), p95Sec: orNull(runs!.p95) },
      database: { bytes: n(sizes[0]!.bytes), ...connections, tables: tables.map((t) => ({ name: t.name, bytes: n(t.bytes) })) },
    };
  }

  async errors(state: 'open' | 'solved'): Promise<ErrorItem[]> {
    return (await this.db.system.errorGroup.findMany({ where: { resolvedAt: state === 'open' ? null : { not: null } }, orderBy: { lastSeen: 'desc' }, take: 100 })).map(item);
  }
  async solve(id: string) {
    const { count } = await this.db.system.errorGroup.updateMany({ where: { id }, data: { resolvedAt: new Date() } });
    if (!count) throw new AppError(404, 'NOT_FOUND');
  }
}
const item = (e: ErrorGroup): ErrorItem => ({ id: e.id, service: e.service as 'api', name: e.name, message: e.message, stack: e.stack, place: e.place, requestId: e.requestId, count: e.count, firstSeen: e.firstSeen.toISOString(), lastSeen: e.lastSeen.toISOString(), solvedAt: e.resolvedAt?.toISOString() ?? null });
