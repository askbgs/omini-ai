import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type Tx, type WhatsappContact, type WhatsappConversation, type WhatsappMessage } from '@omniai/database';
import {
  MILLICREDITS, type Page, type WaAnalytics, type waContactSchema, type waContactUpdateSchema, type WaContactItem, type WaConversationDetail, type WaConversationItem, type WaMessageItem, type waSendSchema,
} from '@omniai/shared';
import { cleanUpload, Storage, type Env } from '@omniai/shared/server';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { ChannelService, WINDOW_MS, withThread, type Thread } from './channel.service.js';
import { templateItem } from './connections.service.js';
import type { MetaError } from './meta.js';

const listed = { contact: true, number: { select: { name: true } }, assignedTo: { select: { id: true, name: true } } } as const;
type Listed = WhatsappConversation & { contact: WhatsappContact; number: { name: string }; assignedTo: { id: string; name: string } | null };
const like = (q: string) => ({ contains: q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const });

/** What people do: read, answer, hand over, and keep the customer list. Shared by everyone in the workspace who may use WhatsApp. */
@Injectable()
export class InboxService {
  private readonly storage: Storage | null;
  constructor(private readonly db: Database, private readonly channel: ChannelService, private readonly audit: AuditService, @Inject(ENV) env: Env) { this.storage = Storage.from(env); }

  // --- Conversations ---

  async conversations(ctx: OrgContext, f: { view: 'open' | 'needsPerson' | 'mine' | 'closed'; q?: string; cursor?: string; limit: number }): Promise<Page<WaConversationItem>> {
    const digits = f.q?.replace(/\D/g, '');
    const rows = await this.db.tenant(ctx.org.id, (tx) => tx.whatsappConversation.findMany({
      where: {
        isClosed: f.view === 'closed', ...(f.view === 'needsPerson' && { needsPerson: true }), ...(f.view === 'mine' && { assignedToId: ctx.user.id }),
        ...(f.q && { OR: [{ contact: { name: like(f.q) } }, { contact: { username: like(f.q) } }, ...(digits && digits.length > 2 ? [{ contact: { phone: { contains: digits.replace(/^0/, '') } } }] : []), { messages: { some: { text: like(f.q) } } }] }),
      },
      include: listed, orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }], take: f.limit + 1, ...(f.cursor && { cursor: { id: f.cursor }, skip: 1 }),
    }));
    return { items: rows.slice(0, f.limit).map(conversationItem), nextCursor: rows.length > f.limit ? rows[f.limit - 1]!.id : null };
  }

  async conversation(ctx: OrgContext, id: string): Promise<WaConversationDetail> {
    const t = await this.db.tenant(ctx.org.id, (tx) => tx.whatsappConversation.findUnique({ where: { id }, include: { ...listed, number: { include: { connection: { select: { status: true } } } } } }));
    if (!t) throw new AppError(404, 'NOT_FOUND');
    const ends = t.lastCustomerAt && new Date(t.lastCustomerAt.getTime() + WINDOW_MS);
    return { ...conversationItem(t), contact: contactItem(t.contact, t.id), windowEndsAt: ends && ends > new Date() ? ends.toISOString() : null, hasAgent: !!t.number.agentId, connected: t.number.connection.status !== 'DISCONNECTED' };
  }

  async messages(ctx: OrgContext, id: string, page: { cursor?: string; limit: number }): Promise<Page<WaMessageItem>> {
    const rows = await this.db.tenant(ctx.org.id, async (tx) => {
      if (!(await tx.whatsappConversation.count({ where: { id } }))) throw new AppError(404, 'NOT_FOUND');
      return tx.whatsappMessage.findMany({ where: { conversationId: id, kind: { not: 'system' } }, include: { user: { select: { name: true } } }, orderBy: [{ sentAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], take: page.limit + 1, ...(page.cursor && { cursor: { id: page.cursor }, skip: 1 }) });
    });
    return { items: await Promise.all(rows.slice(0, page.limit).map((m) => this.messageItem(m))), nextCursor: rows.length > page.limit ? rows[page.limit - 1]!.id : null };
  }

  /** Someone looked. The customer sees the blue ticks only when a person or the assistant is really on it. */
  async read(ctx: OrgContext, id: string) {
    const t = await this.thread(ctx, id);
    if (!t.unread) return;
    const last = await this.db.tenant(ctx.org.id, async (tx) => {
      await tx.whatsappConversation.update({ where: { id }, data: { unread: 0 } });
      return tx.whatsappMessage.findFirst({ where: { conversationId: id, direction: 'IN' }, orderBy: { sentAt: 'desc' } });
    });
    if (last?.metaId && t.handler === 'PERSON' && t.number.connection.status === 'CONNECTED') await this.channel.client(t.number.connection).read(t.number.metaId, last.metaId, false).catch(() => undefined);
  }

  async update(ctx: OrgContext, id: string, input: { handler?: 'AI' | 'PERSON'; assignedToId?: string | null; isClosed?: boolean }) {
    const t = await this.thread(ctx, id);
    if (input.handler === 'AI' && !t.number.agentId) throw new AppError(400, 'VALIDATION_FAILED', [{ field: 'handler', message: 'invalid' }]);
    if (input.assignedToId && !(await this.db.system.organizationMember.findFirst({ where: { organizationId: ctx.org.id, userId: input.assignedToId, role: { permissions: { some: { permissionKey: 'whatsapp.use' } } } } }))) throw new AppError(400, 'VALIDATION_FAILED', [{ field: 'assignedToId', message: 'invalid' }]);
    await this.db.tenant(ctx.org.id, (tx) => tx.whatsappConversation.update({
      where: { id },
      data: { ...input, ...(input.handler === 'AI' && { needsPerson: false, assignedToId: null }), ...(input.handler === 'PERSON' && { assignedToId: input.assignedToId ?? t.assignedToId ?? ctx.user.id }), ...(input.isClosed && { needsPerson: false, unread: 0 }) },
    }));
    if (input.assignedToId && input.assignedToId !== ctx.user.id && input.assignedToId !== t.assignedToId) await this.channel.notify(ctx.org.id, 'whatsapp.use', 'whatsapp.assigned', { name: t.contact.name, by: ctx.user.name }, input.assignedToId);
  }

  // --- Sending ---

  async send(ctx: OrgContext, input: z.output<typeof waSendSchema>): Promise<WaMessageItem> {
    const t = 'conversationId' in input ? await this.thread(ctx, input.conversationId) : await this.startThread(ctx, input.contactId, input.numberId);
    if ('text' in input) {
      this.assertWindow(t);
      return this.sent(ctx, t, { kind: 'text', text: input.text }, (c, n, to) => c.text(n, to, input.text));
    }
    // A template can reach someone who is not expecting anything, so permission is checked here, not left to the person.
    if (t.contact.optedOutAt) throw new AppError(409, 'WA_OPTED_OUT');
    if (!t.contact.optedInAt) throw new AppError(409, 'WA_NO_OPT_IN');
    const row = await this.db.tenant(ctx.org.id, (tx) => tx.whatsappTemplate.findUnique({ where: { id: input.templateId } }));
    const template = row && row.connectionId === t.number.connectionId ? templateItem(row) : null;
    if (!template) throw new AppError(404, 'NOT_FOUND');
    if (!template.sendable) throw new AppError(409, 'WA_TEMPLATE_NOT_READY');
    if (input.params.length !== template.blanks) throw new AppError(400, 'VALIDATION_FAILED', [{ field: 'params', message: 'required' }]);
    const text = [template.header, template.body, template.footer].filter(Boolean).join('\n\n').replace(/\{\{(\d+)\}\}/g, (_, i: string) => input.params[Number(i) - 1] ?? '');
    return this.sent(ctx, t, { kind: 'text', text, templateName: template.name }, (c, n, to) => c.template(n, to, { name: template.name, language: template.language, params: input.params }));
  }

  /** A picture is cleaned like every upload, so the place it was taken does not travel along. Other files must be PDF. */
  async sendFile(ctx: OrgContext, id: string, name: string, bytes: Buffer, caption: string): Promise<WaMessageItem> {
    const t = await this.thread(ctx, id);
    this.assertWindow(t);
    if (!this.storage) throw new AppError(503, 'STORAGE_NOT_CONFIGURED');
    const pdf = bytes.subarray(0, 5).toString('latin1') === '%PDF-';
    const file = pdf ? { data: bytes, mimeType: 'application/pdf' } : await cleanUpload(bytes).catch(() => { throw new AppError(415, 'FILE_UNSUPPORTED'); });
    const key = `${ctx.org.id}/whatsapp/${randomUUID()}`;
    await this.storage.put(key, file.data, file.mimeType);
    const kind = pdf ? 'document' : 'image', clean = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').trim().slice(0, 150) || (pdf ? 'document.pdf' : 'picture');
    return this.sent(ctx, t, { kind, text: caption, mediaKey: key, mediaType: file.mimeType, mediaName: clean, mediaSize: file.data.length }, async (c, n, to) => c.file(n, to, kind, await c.upload(n, file.data, file.mimeType, clean), clean, caption));
  }

  private async sent(ctx: OrgContext, t: Thread, out: { kind: string; text: string; templateName?: string; mediaKey?: string; mediaType?: string; mediaName?: string; mediaSize?: number }, send: Parameters<ChannelService['deliver']>[2]) {
    if (t.number.connection.status === 'DISCONNECTED') throw new AppError(409, 'WA_NOT_CONNECTED');
    // Whoever answers takes the conversation over from the assistant.
    const { message, error } = await this.channel.deliver(t, { ...out, author: 'PERSON', userId: ctx.user.id }, send, { handler: 'PERSON', needsPerson: false, unread: 0, answeredUntil: new Date(), isClosed: false, assignedToId: t.assignedToId ?? ctx.user.id });
    if (error) throw new AppError((error as MetaError).problem === 'WA_UNREACHABLE' ? 503 : 409, error.problem, [{ field: 'meta', message: error.message }]);
    return this.messageItem({ ...message, user: { name: ctx.user.name } });
  }

  private assertWindow(t: Thread) { if (!this.channel.windowOpen(t)) throw new AppError(409, 'WA_WINDOW_CLOSED'); }

  private async thread(ctx: OrgContext, id: string): Promise<Thread> {
    const t = await this.db.tenant(ctx.org.id, (tx) => tx.whatsappConversation.findUnique({ where: { id }, include: withThread }));
    if (!t) throw new AppError(404, 'NOT_FOUND');
    return t;
  }

  private startThread(ctx: OrgContext, contactId: string, numberId: string): Promise<Thread> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const [contact, number] = [await tx.whatsappContact.findUnique({ where: { id: contactId } }), await tx.whatsappPhoneNumber.findUnique({ where: { id: numberId } })];
      if (!contact || !number) throw new AppError(404, 'NOT_FOUND');
      if (contact.optedOutAt) throw new AppError(409, 'WA_OPTED_OUT');
      if (!contact.optedInAt) throw new AppError(409, 'WA_NO_OPT_IN');
      return tx.whatsappConversation.upsert({ where: { numberId_contactId: { numberId, contactId } }, create: { organizationId: ctx.org.id, numberId, contactId, handler: 'PERSON', assignedToId: ctx.user.id }, update: {}, include: withThread });
    });
  }

  private async messageItem(m: WhatsappMessage & { user?: { name: string } | null }): Promise<WaMessageItem> {
    let media: WaMessageItem['media'] = null;
    if (m.mediaKey && this.storage) {
      const type = m.mediaType ?? 'application/octet-stream', name = m.mediaName ?? `${m.kind}.${type.split('/')[1]?.replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin'}`;
      const downloadUrl = await this.storage.link(m.mediaKey, 'application/octet-stream', name);
      // Only these can be shown in the page. Anything else a stranger sent is a download and never opens here.
      const shown = /^(image\/(jpeg|png|webp)|audio\/(ogg|mpeg|mp4|aac|amr)|video\/(mp4|3gpp))$/.test(type);
      media = { url: shown ? await this.storage.link(m.mediaKey, type) : downloadUrl, downloadUrl, type: shown ? type : 'file', name: m.mediaName };
    }
    return {
      id: m.id, direction: m.direction, author: m.author, userName: m.user?.name ?? null, kind: m.kind, text: m.text, media, mediaMissing: !!m.mediaId && !m.mediaKey, templateName: m.templateName, status: m.status,
      errorCode: m.errorCode, errorText: m.errorText, credits: Number(m.millicredits) / MILLICREDITS, sentAt: m.sentAt.toISOString(),
    };
  }

  // --- Contacts ---

  async contacts(ctx: OrgContext, f: { q?: string; tag?: string; cursor?: string; limit: number }): Promise<Page<WaContactItem> & { tags: string[] }> {
    const digits = f.q?.replace(/\D/g, '').replace(/^0/, '');
    return this.db.tenant(ctx.org.id, async (tx) => {
      const rows = await tx.whatsappContact.findMany({
        where: { ...(f.tag && { tags: { has: f.tag } }), ...(f.q && { OR: [{ name: like(f.q) }, { username: like(f.q) }, { email: like(f.q) }, ...(digits && digits.length > 2 ? [{ phone: { contains: digits } }] : [])] }) },
        include: { conversations: { select: { id: true }, orderBy: { lastMessageAt: 'desc' }, take: 1 } }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: f.limit + 1, ...(f.cursor && { cursor: { id: f.cursor }, skip: 1 }),
      });
      const tags = await tx.$queryRaw<{ tag: string }[]>`SELECT DISTINCT unnest(tags) AS tag FROM whatsapp_contacts ORDER BY tag LIMIT 100`;
      return { items: rows.slice(0, f.limit).map((c) => contactItem(c, c.conversations[0]?.id ?? null)), nextCursor: rows.length > f.limit ? rows[f.limit - 1]!.id : null, tags: tags.map((x) => x.tag) };
    });
  }

  async createContact(ctx: OrgContext, { optIn, optInSource, email, ...input }: z.output<typeof waContactSchema>) {
    return this.db.tenant(ctx.org.id, (tx) => tx.whatsappContact.create({ data: { ...input, email: email || null, organizationId: ctx.org.id, ...(optIn && { optedInAt: new Date(), optInSource }) }, select: { id: true } })).catch((e: unknown) => {
      throw e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' ? new AppError(409, 'CONTACT_EXISTS') : e;
    });
  }

  async updateContact(ctx: OrgContext, id: string, { optIn, optInSource, email, ...input }: z.output<typeof waContactUpdateSchema>) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const c = await this.contact(tx, id);
      // Someone who wrote STOP can only be added again after agreeing again.
      await tx.whatsappContact.update({ where: { id }, data: { ...input, ...(email !== undefined && { email: email || null }), ...(optIn === true && { optedInAt: new Date(), optInSource, optedOutAt: null }), ...(optIn === false && { optedInAt: null, optInSource: null, optedOutAt: c.optedOutAt }) } });
    });
  }

  /** Everything known about the person goes: profile, messages and files. */
  async removeContact(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const c = await this.contact(tx, id);
      await tx.whatsappContact.delete({ where: { id } });
      await this.audit.record(tx, ctx, 'whatsapp.contact_removed', ctx.org.id, { name: c.name });
    });
  }

  private async contact(tx: Tx, id: string) {
    const c = await tx.whatsappContact.findUnique({ where: { id } });
    if (!c) throw new AppError(404, 'NOT_FOUND');
    return c;
  }

  /** People who can be given a conversation. */
  async colleagues(ctx: OrgContext) {
    const rows = await this.db.system.organizationMember.findMany({ where: { organizationId: ctx.org.id, role: { permissions: { some: { permissionKey: 'whatsapp.use' } } } }, select: { user: { select: { id: true, name: true } } }, orderBy: { user: { name: 'asc' } } });
    return rows.map((r) => r.user);
  }

  // --- Figures ---

  analytics(ctx: OrgContext, days: number): Promise<WaAnalytics> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const from = new Date(Date.now() - (days - 1) * 86_400_000);
      const start = Prisma.sql`(date_trunc('day', ${from}::timestamptz AT TIME ZONE 'Asia/Colombo') AT TIME ZONE 'Asia/Colombo')`;
      const [m] = await tx.$queryRaw<Record<'received' | 'ai' | 'person' | 'auto' | 'failed' | 'delivered' | 'read' | 'conversations' | 'billable' | 'spent', bigint>[]>`
        SELECT count(*) FILTER (WHERE direction = 'IN') AS received, count(*) FILTER (WHERE author = 'AI' AND status <> 'FAILED') AS ai, count(*) FILTER (WHERE author = 'PERSON' AND status <> 'FAILED') AS person,
          count(*) FILTER (WHERE author = 'AUTO' AND status <> 'FAILED') AS auto, count(*) FILTER (WHERE status = 'FAILED') AS failed, count(*) FILTER (WHERE status IN ('DELIVERED', 'READ')) AS delivered, count(*) FILTER (WHERE status = 'READ') AS read,
          count(DISTINCT conversation_id) AS conversations, count(*) FILTER (WHERE is_billable) AS billable, coalesce(sum(millicredits), 0)::bigint AS spent
        FROM whatsapp_messages WHERE sent_at >= ${start} AND kind <> 'system'`;
      const [a] = await tx.$queryRaw<{ seconds: number | null }[]>`
        WITH marked AS (SELECT conversation_id, sent_at, direction, author, lag(direction) OVER w AS before FROM whatsapp_messages WHERE sent_at >= ${start} AND kind NOT IN ('system', 'reaction', 'sticker', 'unsupported') AND author <> 'AUTO' AND status <> 'FAILED' WINDOW w AS (PARTITION BY conversation_id ORDER BY sent_at, created_at)),
        asked AS (SELECT conversation_id, sent_at FROM marked WHERE direction = 'IN' AND before IS DISTINCT FROM 'IN')
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM answer.sent_at - asked.sent_at))::float8 AS seconds FROM asked
        JOIN LATERAL (SELECT sent_at FROM marked o WHERE o.conversation_id = asked.conversation_id AND o.direction = 'OUT' AND o.sent_at >= asked.sent_at ORDER BY o.sent_at LIMIT 1) answer ON true`;
      const perDay = await tx.$queryRaw<{ date: string; received: bigint; sent: bigint }[]>`
        SELECT to_char(d, 'YYYY-MM-DD') AS date, count(m.id) FILTER (WHERE m.direction = 'IN') AS received, count(m.id) FILTER (WHERE m.direction = 'OUT' AND m.status <> 'FAILED') AS sent
        FROM generate_series(date_trunc('day', ${from}::timestamptz AT TIME ZONE 'Asia/Colombo'), date_trunc('day', now() AT TIME ZONE 'Asia/Colombo'), interval '1 day') d
        LEFT JOIN whatsapp_messages m ON m.sent_at >= d AT TIME ZONE 'Asia/Colombo' AND m.sent_at < (d + interval '1 day') AT TIME ZONE 'Asia/Colombo' AND m.kind <> 'system' GROUP BY d ORDER BY d`;
      const [newContacts, needsPerson] = await Promise.all([tx.whatsappContact.count({ where: { createdAt: { gte: from } } }), tx.whatsappConversation.count({ where: { needsPerson: true, isClosed: false } })]);
      return {
        received: Number(m!.received), sentByAi: Number(m!.ai), sentByPerson: Number(m!.person), sentAuto: Number(m!.auto), failed: Number(m!.failed), delivered: Number(m!.delivered), read: Number(m!.read), conversations: Number(m!.conversations), newContacts, needsPerson,
        credits: Number(m!.spent) / MILLICREDITS, billable: Number(m!.billable), answerSeconds: a?.seconds ?? null, days: perDay.map((d) => ({ date: d.date, received: Number(d.received), sent: Number(d.sent) })),
      };
    });
  }
}

const conversationItem = (t: Listed): WaConversationItem => ({
  id: t.id, contact: { id: t.contact.id, name: t.contact.name, phone: t.contact.phone, username: t.contact.username }, numberId: t.numberId, numberName: t.number.name, handler: t.handler, isClosed: t.isClosed, needsPerson: t.needsPerson, unread: t.unread, preview: t.preview,
  assignedTo: t.assignedTo, lastMessageAt: t.lastMessageAt.toISOString(),
});
const contactItem = (c: WhatsappContact, conversationId: string | null): WaContactItem => ({
  id: c.id, phone: c.phone, username: c.username, name: c.name, email: c.email, notes: c.notes, tags: c.tags, optedInAt: c.optedInAt?.toISOString() ?? null, optInSource: c.optInSource, optedOutAt: c.optedOutAt?.toISOString() ?? null, createdAt: c.createdAt.toISOString(), conversationId,
});
