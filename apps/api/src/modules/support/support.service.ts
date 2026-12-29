import { Inject, Injectable } from '@nestjs/common';
import type { SupportMessage, SupportTicket, User } from '@omniai/database';
import { STAFF_CAN, type Page, type TicketDetail, type TicketItem, type TicketStatus } from '@omniai/shared';
import type { Env } from '@omniai/shared/server';
import type { AuthedContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { MailService } from '../mail/mail.service.js';

const MAX_OPEN = 10, MAX_MESSAGES = 200, PAGE = 50;
type Row = SupportTicket & { user: User; organization: { name: string } };
const withPeople = { user: true, organization: { select: { name: true } } } as const;

/** Questions to the people who run the platform. A ticket belongs to its author; colleagues do not see it. */
@Injectable()
export class SupportService {
  constructor(private readonly db: Database, private readonly audit: AuditService, private readonly mail: MailService, @Inject(ENV) private readonly env: Env) {}

  async mine(ctx: AuthedContext): Promise<TicketItem[]> { return (await this.db.system.supportTicket.findMany({ where: { userId: ctx.user.id }, orderBy: { lastMessageAt: 'desc' }, take: 100 })).map((t) => ({ id: t.id, subject: t.subject, status: t.status, at: t.lastMessageAt.toISOString() })); }
  async open(ctx: AuthedContext, input: { organizationId: string; subject: string; body: string }): Promise<{ id: string }> {
    // Works in a suspended workspace, too: that is when people need it.
    if (!(await this.db.system.organizationMember.count({ where: { organizationId: input.organizationId, userId: ctx.user.id } }))) throw new AppError(403, 'FORBIDDEN');
    if ((await this.db.system.supportTicket.count({ where: { userId: ctx.user.id, status: { not: 'CLOSED' } } })) >= MAX_OPEN) throw new AppError(409, 'LIMIT_REACHED');
    const { id } = await this.db.system.$transaction(async (tx) => {
      const t = await tx.supportTicket.create({ data: { organizationId: input.organizationId, userId: ctx.user.id, subject: input.subject, messages: { create: { authorId: ctx.user.id, fromStaff: false, body: input.body } } } });
      await this.audit.record(tx, ctx, 'support.opened', null, { subject: input.subject });
      return t;
    });
    await this.tellStaff(input.subject, ctx.user.name, id);
    return { id };
  }
  async read(ctx: AuthedContext, id: string, staff: boolean): Promise<TicketDetail> {
    const t = await this.db.system.supportTicket.findFirst({ where: { id, ...(!staff && { userId: ctx.user.id }) }, include: { ...withPeople, messages: { orderBy: { createdAt: 'asc' }, include: { author: { select: { name: true } } } } } });
    if (!t) throw new AppError(404, 'NOT_FOUND');
    // The customer sees an answer from OmniAI, not the name of the person who wrote it.
    const message = (m: SupportMessage & { author: { name: string } | null }) => ({ id: m.id, staff: m.fromStaff, author: m.fromStaff && !staff ? null : (m.author?.name ?? null), body: m.body, at: m.createdAt.toISOString() });
    return { ...item(t, staff), messages: t.messages.map(message) };
  }
  async write(ctx: AuthedContext, id: string, body: string, staff: boolean) {
    const t = await this.db.system.$transaction(async (tx) => {
      const t = await tx.supportTicket.findFirst({ where: { id, ...(!staff && { userId: ctx.user.id }) }, include: withPeople });
      if (!t) throw new AppError(404, 'NOT_FOUND');
      if ((await tx.supportMessage.count({ where: { ticketId: id } })) >= MAX_MESSAGES) throw new AppError(409, 'LIMIT_REACHED');
      await tx.supportMessage.create({ data: { ticketId: id, authorId: ctx.user.id, fromStaff: staff, body } });
      await tx.supportTicket.update({ where: { id }, data: { status: staff ? 'ANSWERED' : 'OPEN', lastMessageAt: new Date() } }); // writing into a closed one opens it again
      if (staff) {
        await tx.notification.create({ data: { userId: t.userId, type: 'support.answered', params: { subject: t.subject, href: `/help?ticket=${id}` } } });
        await this.audit.record(tx, ctx, 'support.answered', null, { subject: t.subject, email: t.user.email });
      }
      return t;
    });
    if (staff) await this.mail.send({ to: t.user.email, locale: t.user.locale, template: 'support', vars: { subject: t.subject, url: `${this.env.APP_URL}/help?ticket=${id}` } }, `support-${id}-${Date.now()}`, ctx.requestId);
    else await this.tellStaff(t.subject, ctx.user.name, id);
  }
  async close(ctx: AuthedContext, id: string, staff: boolean) {
    const [t] = await this.db.system.supportTicket.updateManyAndReturn({ where: { id, status: { not: 'CLOSED' }, ...(!staff && { userId: ctx.user.id }) }, data: { status: 'CLOSED' } });
    if (!t) throw new AppError(404, 'NOT_FOUND');
    if (staff) await this.audit.record(this.db.system, ctx, 'support.closed', null, { subject: t.subject });
  }
  async all(status: TicketStatus | undefined, cursor: string | undefined): Promise<Page<TicketItem>> {
    // Who has waited longest comes first; what is done, newest first.
    const order = status === 'OPEN' ? ('asc' as const) : ('desc' as const);
    const rows = await this.db.system.supportTicket.findMany({ where: { ...(status && { status }) }, include: withPeople, orderBy: [{ lastMessageAt: order }, { id: order }], take: PAGE + 1, ...(cursor && { cursor: { id: cursor }, skip: 1 }) });
    return { items: rows.slice(0, PAGE).map((t) => item(t, true)), nextCursor: rows.length > PAGE ? rows[PAGE - 1]!.id : null };
  }
  private async tellStaff(subject: string, name: string, id: string) {
    const roles = (['SUPPORT', 'ADMIN'] as const).filter((r) => STAFF_CAN[r].includes('support'));
    const staff = await this.db.system.user.findMany({ where: { platformRole: { in: roles }, suspendedAt: null }, select: { id: true }, take: 100 });
    await this.db.system.notification.createMany({ data: staff.map((s) => ({ userId: s.id, type: 'support.new', params: { subject, name, href: `/admin/support?ticket=${id}` } })) });
  }
}
const item = (t: Row, staff: boolean): TicketItem => ({ id: t.id, subject: t.subject, status: t.status, at: t.lastMessageAt.toISOString(), ...(staff && { from: { name: t.user.name, email: t.user.email, workspace: t.organization.name, userId: t.userId, workspaceId: t.organizationId } }) });
