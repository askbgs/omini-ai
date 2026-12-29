import { Injectable } from '@nestjs/common';
import type { AuditLog, Prisma } from '@omniai/database';
import { PLATFORM_AREAS, type AuditItem, type auditFilterSchema, type Page } from '@omniai/shared';
import type { z } from 'zod';
import type { OrgContext } from '../../common/context.js';
import { Database } from '../../common/infra.module.js';

type Filter = z.output<typeof auditFilterSchema>;
const PAGE = 50, EXPORT = 10_000;
/** Done by the people who run the platform. A workspace learns what was done, not who or from where. */
const BY_STAFF = new Set(['credits.adjusted', 'billing.given', 'billing.refunded', 'billing.refund_asked', 'org.suspended', 'org.unsuspended']);

@Injectable()
export class AuditReader {
  constructor(private readonly db: Database) {}

  private where(f: Filter): Prisma.AuditLogWhereInput {
    return {
      ...(f.area && { action: { startsWith: `${f.area}.` } }), ...(f.person && { actorId: f.person }),
      // Days as people here count them.
      ...((f.from || f.to) && { createdAt: { ...(f.from && { gte: new Date(`${f.from}T00:00:00+05:30`) }), ...(f.to && { lt: new Date(new Date(`${f.to}T00:00:00+05:30`).getTime() + 86_400_000) }) } }),
    };
  }
  async ofWorkspace(ctx: OrgContext, f: Filter, page: { cursor?: string } | 'all'): Promise<Page<AuditItem>> {
    if (f.area && PLATFORM_AREAS.includes(f.area)) return { items: [], nextCursor: null };
    const rows = await this.db.tenant(ctx.org.id, (tx) => tx.auditLog.findMany({ where: { AND: [this.where(f), ...(f.person ? [{ action: { notIn: [...BY_STAFF] } }] : [])] }, ...window(page) }));
    return slice(rows.map((r) => (BY_STAFF.has(r.action) ? item({ ...r, actorName: 'OmniAI', ipAddress: null }) : item(r))), page);
  }
  async ofPlatform(f: Filter, page: { cursor?: string } | 'all'): Promise<Page<AuditItem>> {
    const db = this.db.system;
    const some = { contains: f.q, mode: 'insensitive' as const };
    const [people, orgs] = f.q ? await Promise.all([db.user.findMany({ where: { OR: [{ email: some }, { name: some }] }, select: { id: true }, take: 200 }), db.organization.findMany({ where: { name: some }, select: { id: true }, take: 200 })]) : [[], []];
    const rows = await db.auditLog.findMany({ where: { AND: [this.where(f), ...(f.q ? [{ OR: [{ actorId: { in: people.map((p) => p.id) } }, { organizationId: { in: orgs.map((o) => o.id) } }, { ipAddress: f.q }, { requestId: f.q }] }] : [])] }, ...window(page) });
    const names = new Map((await db.organization.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => r.organizationId ?? []))] } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
    return slice(rows.map((r) => ({ ...item(r), workspace: r.organizationId ? (names.get(r.organizationId) ?? null) : null })), page);
  }
  csv(items: AuditItem[]): string {
    const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`; // a spreadsheet must not run it as a formula
    return `\ufeff${['time', 'action', 'person', 'workspace', 'ip', 'details'].join(',')}\r\n${items.map((i) => [i.at, i.action, i.actorName ?? '', i.workspace ?? '', i.ip ?? '', Object.entries(i.metadata).map(([k, v]) => `${k}: ${v}`).join('; ')].map(cell).join(',')).join('\r\n')}\r\n`;
  }
}
const window = (page: { cursor?: string } | 'all') => ({ orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], take: page === 'all' ? EXPORT : PAGE + 1, ...(page !== 'all' && page.cursor && { cursor: { id: page.cursor }, skip: 1 }) });
const slice = (items: AuditItem[], page: { cursor?: string } | 'all'): Page<AuditItem> => (page === 'all' || items.length <= PAGE ? { items, nextCursor: null } : { items: items.slice(0, PAGE), nextCursor: items[PAGE - 1]!.id });
export const item = (r: AuditLog): AuditItem => ({ id: r.id, action: r.action, actorName: r.actorName, metadata: r.metadata as Record<string, string>, ip: r.ipAddress, at: r.createdAt.toISOString(), workspace: null });
