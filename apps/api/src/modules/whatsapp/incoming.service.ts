import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { AiError, type ChatMessage } from '@omniai/ai';
import { Prisma, type AiModel, type Tx, type WhatsappConnection, type WhatsappContact, type WhatsappMessage } from '@omniai/database';
import { agentConfigSchema, type AgentConfig, type Locale } from '@omniai/shared';
import { forProvider, QUEUES, sha256, Storage, type Env, type WhatsappJob } from '@omniai/shared/server';
import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { AppError } from '../../common/errors.js';
import { Database, ENV, LOGGER, REDIS } from '../../common/infra.module.js';
import { Switchboard } from '../platform/switchboard.js';
import { customerPrompt, HANDOVER } from '../agents/customer-prompt.js';
import { SpeechService } from '../ai/speech.service.js';
import { TextService } from '../ai/text.service.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { WorkflowStarter } from '../workflows/starter.js';
import { ChannelService, withThread, type Thread } from './channel.service.js';
import { startOfDay } from './connections.service.js';
import { MetaError } from './meta.js';
import { contentOf, isOpen, messagesValue, optWord, templateStatusValue, toWhatsApp, userIdValue, webhookBody, type IncomingContact, type IncomingMessage, type IncomingStatus } from './webhook.js';

const MAX_FILE = 25_000_000;
const MAX_REPLIES_PER_HOUR = 30;
const LEASE_MS = 150_000;
const HISTORY = 20;
const MINUTE = 60_000;
const NOBODY = '00000000-0000-0000-0000-000000000000';
/** Kinds that nobody has to answer. */
const SILENT = ['system', 'reaction', 'unsupported', 'sticker'];
const STOPPED = {
  en: 'You will not receive offers or updates from us any more. Write START to change this. You can still write to us here at any time.',
  ta: 'இனி எங்களிடமிருந்து சலுகைகளோ அறிவிப்புகளோ வராது. மாற்ற START என்று எழுதுங்கள். எப்போது வேண்டுமானாலும் இங்கே எங்களுக்கு எழுதலாம்.',
  si: 'අපෙන් දීමනා හෝ යාවත්කාලීන කිරීම් තවදුරටත් නොලැබේ. මෙය වෙනස් කිරීමට START ලෙස ලියන්න. ඔබට ඕනෑම වේලාවක මෙහි අපට ලිවිය හැක.',
};
const RANK = { PENDING: 0, SENT: 1, DELIVERED: 2, READ: 3 } as const;
type Reply = Extract<WhatsappJob, { conversationId: string }>;
interface Assistant { name: string; config: AgentConfig; model: AiModel }

/** Everything that comes from Meta: checked, stored, worked through in the background, and answered. */
@Injectable()
export class IncomingService implements OnModuleInit, OnApplicationShutdown {
  /** People write in several short messages. A short wait answers them together. */
  static replyDelayMs = 2500;
  private readonly queue: Queue<WhatsappJob>;
  private worker?: Worker<WhatsappJob>;
  private workerRedis?: Redis;
  private readonly storage: Storage | null;

  constructor(
    private readonly db: Database, private readonly channel: ChannelService, private readonly text: TextService, private readonly speech: SpeechService, private readonly knowledge: KnowledgeService, private readonly workflows: WorkflowStarter, private readonly switches: Switchboard,
    @Inject(ENV) env: Env, @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger,
  ) {
    this.queue = new Queue(QUEUES.whatsapp, { connection: redis, defaultJobOptions: { attempts: 6, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: true, removeOnFail: true } });
    this.storage = Storage.from(env);
  }

  onModuleInit() {
    this.workerRedis = this.redis.duplicate({ maxRetriesPerRequest: null }).on('error', () => undefined);
    this.worker = new Worker(QUEUES.whatsapp, async (job) => {
      if ('eventId' in job.data) await this.process(job.data.eventId);
      else if ('conversationId' in job.data) await this.reply(job.data as Reply);
      else await this.sweep();
    }, { connection: this.workerRedis, concurrency: 10, lockDuration: 60_000 });
    this.worker.on('failed', (job, error) => this.logger.warn({ job: job?.name, attempt: job?.attemptsMade, err: error.message }, 'WhatsApp job failed'));
    this.worker.on('error', () => undefined); // the main connection already logs outages
    void this.queue.upsertJobScheduler('sweep', { every: MINUTE }, { name: 'sweep', data: {} }).catch((e: Error) => this.logger.error({ err: e.message }, 'could not schedule the WhatsApp sweep'));
  }

  async onApplicationShutdown() {
    await this.worker?.close().catch(() => undefined);
    this.workerRedis?.disconnect(); // BullMQ leaves connections open that it did not make
    await this.queue.close().catch(() => undefined);
  }

  // --- The door ---

  /** Meta's question before it delivers anything: do you know the agreed word? */
  async verify(connectionId: string, query: Record<string, unknown>): Promise<string> {
    const c = await this.db.system.whatsappConnection.findUnique({ where: { id: connectionId } });
    const given = query['hub.verify_token'], challenge = query['hub.challenge'];
    if (!c || c.status === 'DISCONNECTED' || query['hub.mode'] !== 'subscribe' || typeof given !== 'string' || typeof challenge !== 'string' || !/^[\w.-]{1,200}$/.test(challenge) || !same(given, this.channel.unseal(c.id, 'verify', c.verifyToken))) throw new AppError(403, 'FORBIDDEN');
    return challenge;
  }

  /** Stored first and answered at once. Meta sends again whatever is not confirmed, so the same call may come twice. */
  async receive(connectionId: string, raw: Buffer | undefined, signature: string | undefined) {
    const c = await this.db.system.whatsappConnection.findUnique({ where: { id: connectionId } });
    if (!c?.appSecret || !raw) throw new AppError(403, 'FORBIDDEN');
    if (!signature || !same(signature, `sha256=${createHmac('sha256', this.channel.unseal(c.id, 'secret', c.appSecret)).update(raw).digest('hex')}`)) throw new AppError(403, 'FORBIDDEN');
    let payload: Prisma.InputJsonValue;
    try { payload = JSON.parse(raw.toString('utf8').replaceAll('\\u0000', '')) as Prisma.InputJsonValue; } catch { throw new AppError(400, 'VALIDATION_FAILED'); }
    const event = await this.db.tenant(c.organizationId, async (tx) => {
      await tx.whatsappConnection.update({ where: { id: c.id }, data: { lastWebhookAt: new Date() } });
      const [row] = await tx.whatsappWebhookEvent.createManyAndReturn({ data: [{ organizationId: c.organizationId, connectionId: c.id, hash: sha256(raw.toString('base64')), payload }], skipDuplicates: true, select: { id: true } });
      return row;
    });
    // If Redis is away, the sweep finds the event.
    if (event) await this.queue.add('event', { eventId: event.id }, { jobId: event.id }).catch((e: Error) => this.logger.error({ err: e.message }, 'could not queue a WhatsApp event'));
  }

  // --- Working through an event ---

  async process(eventId: string) {
    const event = await this.db.system.whatsappWebhookEvent.findUnique({ where: { id: eventId }, include: { connection: true } });
    if (!event || event.processedAt || event.connection.status === 'DISCONNECTED') return;
    const attempts = event.attempts + 1;
    try {
      const body = webhookBody.safeParse(event.payload);
      for (const entry of body.success ? body.data.entry : []) {
        if (entry.id !== event.connection.wabaId) continue;
        for (const change of entry.changes) await this.change(event.connection, change.field, change.value, attempts);
      }
      await this.db.system.whatsappWebhookEvent.update({ where: { id: eventId }, data: { processedAt: new Date(), attempts, error: null } });
    } catch (error) {
      await this.db.system.whatsappWebhookEvent.update({ where: { id: eventId }, data: { attempts, error: (error as Error).message.slice(0, 500) } });
      throw error;
    }
  }

  private async change(c: WhatsappConnection, field: string, value: unknown, attempts: number) {
    if (field === 'messages') {
      const v = messagesValue.parse(value);
      for (const m of v.messages) await this.message(c, v.metadata, m, v.contacts.find((x) => (m.from_user_id && x.user_id === m.from_user_id) || (m.from && x.wa_id === m.from)) ?? v.contacts[0]);
      for (const s of v.statuses) await this.status(c, s, attempts);
    } else if (field === 'message_template_status_update') {
      const v = templateStatusValue.parse(value);
      await this.db.tenant(c.organizationId, (tx) => tx.whatsappTemplate.updateMany({ where: { connectionId: c.id, metaId: v.message_template_id }, data: { status: v.event, reason: v.reason && v.reason !== 'NONE' ? v.reason : null } }));
    } else if (field === 'user_id_update') {
      for (const u of userIdValue.parse(value).user_id_update) await this.db.tenant(c.organizationId, async (tx) => {
        if (!(await tx.whatsappContact.count({ where: { waUserId: u.user_id.current } }))) await tx.whatsappContact.updateMany({ where: { waUserId: u.user_id.previous }, data: { waUserId: u.user_id.current } });
      });
    }
  }

  private async message(c: WhatsappConnection, meta: { phone_number_id: string; display_phone_number: string }, m: IncomingMessage, who: IncomingContact | undefined) {
    const key = m.from_user_id ?? m.from;
    if (m.group_id || !key) return;
    const orgId = c.organizationId;
    const content = contentOf(m);
    const sentAt = new Date(Math.min(m.timestamp * 1000, Date.now()));
    const saved = await this.db.tenant(orgId, async (tx) => {
      // One at a time per person, so two quick messages cannot create the person twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wa:${orgId}:${key}`}))`;
      if (await tx.whatsappMessage.count({ where: { metaId: m.id } })) return null;
      const contact = await this.contact(tx, orgId, m, who);
      const number = await tx.whatsappPhoneNumber.upsert({
        where: { connectionId_metaId: { connectionId: c.id, metaId: meta.phone_number_id } }, update: {},
        create: { organizationId: orgId, connectionId: c.id, metaId: meta.phone_number_id, displayNumber: meta.display_phone_number, name: meta.display_phone_number || 'WhatsApp', isRegistered: true },
      });
      const handler = number.agentId ? 'AI' as const : 'PERSON' as const;
      const before = await tx.whatsappConversation.findUnique({ where: { numberId_contactId: { numberId: number.id, contactId: contact.id } } });
      const t = before ?? (await tx.whatsappConversation.create({ data: { organizationId: orgId, numberId: number.id, contactId: contact.id, handler, lastMessageAt: sentAt } }));
      const row = await tx.whatsappMessage.create({
        data: { organizationId: orgId, conversationId: t.id, direction: 'IN', author: 'CUSTOMER', metaId: m.id, kind: content.kind, text: content.text.slice(0, 20_000), mediaId: content.media?.id, mediaType: content.media?.type, mediaName: content.media?.name?.slice(0, 200), status: 'RECEIVED', sentAt, createdAt: new Date() }, // inside the lock, so the order is the order of arrival
      });
      if (content.kind === 'system') return { row, contact, numberId: number.id, answer: false };
      await tx.whatsappConversation.update({
        where: { id: t.id },
        data: {
          preview: (content.text || content.media?.name || `[${content.kind}]`).slice(0, 200), lastMessageAt: later(t.lastMessageAt, sentAt), lastCustomerAt: later(t.lastCustomerAt, sentAt), ...(content.answer && { unread: { increment: 1 } }),
          // Someone who writes again after the matter was closed starts fresh.
          ...(t.isClosed && { isClosed: false, handler, assignedToId: null, needsPerson: false }),
        },
      });
      const word = content.kind === 'text' ? optWord(content.text) : null;
      if (word === 'STOP') await tx.whatsappContact.update({ where: { id: contact.id }, data: { optedOutAt: new Date() } });
      if (word === 'START' && contact.optedOutAt) await tx.whatsappContact.update({ where: { id: contact.id }, data: { optedOutAt: null } });
      return { row, contact, numberId: number.id, answer: content.answer };
    });
    if (!saved) return;
    let text = content.text;
    if (content.kind === 'audio') {
      // Answers wait for the words, also when the customer goes on typing meanwhile.
      await this.redis.set(hearing(saved.row.id), '1', 'PX', LEASE_MS).catch(() => null);
      const file = await this.fetchFile(c, saved.row);
      if (file) text = await this.hear(c, saved.row, file);
      await this.redis.del(hearing(saved.row.id)).catch(() => 0);
    } else if (content.media) await this.fetchFile(c, saved.row);
    if (!saved.answer) return;
    // STOP and START are between the customer and the business, never the start of something automatic.
    const taken = content.kind === 'text' && optWord(content.text) ? false : await this.workflows.whatsapp(orgId, saved.numberId, {
      text: text.slice(0, 20_000), name: saved.contact.name, phone: saved.contact.phone ? `+${saved.contact.phone}` : '', contact_id: saved.contact.id, conversation_id: saved.row.conversationId, kind: content.kind, message_id: saved.row.id,
    }).catch((e: Error) => { this.logger.error({ err: e.message }, 'could not look for WhatsApp workflows'); return false; });
    // Marked as answered, so neither the assistant nor the sweep speaks as well.
    if (taken) { await this.db.tenant(orgId, (tx) => tx.whatsappConversation.update({ where: { id: saved.row.conversationId }, data: { answeredUntil: saved.row.createdAt } })); return; }
    await this.queue.add('reply', { organizationId: orgId, conversationId: saved.row.conversationId, messageId: saved.row.id }, { delay: IncomingService.replyDelayMs, jobId: `reply-${saved.row.id}` });
  }

  private async contact(tx: Tx, organizationId: string, m: IncomingMessage, who: IncomingContact | undefined): Promise<WhatsappContact> {
    const phone = m.from ?? who?.wa_id ?? null, waUserId = m.from_user_id ?? who?.user_id ?? null, username = who?.profile?.username ?? undefined;
    const [byId, byPhone] = [waUserId && (await tx.whatsappContact.findFirst({ where: { waUserId } })), phone && (await tx.whatsappContact.findFirst({ where: { phone } }))];
    const found = byId || byPhone;
    if (!found) return tx.whatsappContact.create({ data: { organizationId, phone, waUserId, username, name: (who?.profile?.name || username || (phone ? `+${phone}` : 'WhatsApp')).slice(0, 80) } });
    // What was missing is filled in, unless it already belongs to another entry.
    const data = { ...(!found.phone && phone && !byPhone && { phone }), ...(found.waUserId !== waUserId && waUserId && !byId && { waUserId }), ...(username && username !== found.username && { username }) };
    return Object.keys(data).length ? tx.whatsappContact.update({ where: { id: found.id }, data }) : found;
  }

  /** Writes down what a voice message says. When that fails, it stays a recording that people can play. */
  private async hear(c: WhatsappConnection, row: WhatsappMessage, file: { bytes: Buffer; type: string }): Promise<string> {
    try {
      if (!(await this.switches.mayWork(c.organizationId, 'whatsapp'))) return '';
      // A model that costs credits only listens for the assistant, and within its limit for the day.
      if (await this.speech.costs()) {
        const t = await this.db.tenant(c.organizationId, (tx) => tx.whatsappConversation.findUnique({ where: { id: row.conversationId }, include: withThread }));
        if (t?.handler !== 'AI' || (await this.spentToday(t)) >= BigInt(this.channel.settings(t.number).dailyCredits) * 1000n) return '';
      }
      const payer = await this.payer(c.organizationId, c.createdById);
      const { locale } = await this.db.system.user.findUniqueOrThrow({ where: { id: payer }, select: { locale: true } });
      const { text, millicredits } = await this.speech.transcribe({ organizationId: c.organizationId, userId: payer, module: 'whatsapp', requestId: `wa-${row.id}`, mimeType: file.type, data: file.bytes, language: 'auto', fallback: locale as Locale, patient: true });
      await this.db.tenant(c.organizationId, async (tx) => {
        await tx.whatsappMessage.update({ where: { id: row.id }, data: { text, millicredits } });
        const last = await tx.whatsappMessage.findFirst({ where: { conversationId: row.conversationId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } });
        if (last?.id === row.id) await tx.whatsappConversation.update({ where: { id: row.conversationId }, data: { preview: text.slice(0, 200) } });
      });
      return text;
    } catch (error) {
      // Silence, music, a strange format or a very long message are nobody's fault.
      const code = error instanceof AppError ? error.code : null;
      this.logger[code && code !== 'SPEECH_UNAVAILABLE' ? 'info' : 'error']({ messageId: row.id, code, err: (error as Error).message }, 'could not write down a voice message');
      return '';
    }
  }

  private async fetchFile(c: WhatsappConnection, row: WhatsappMessage): Promise<{ bytes: Buffer; type: string } | null> {
    if (!this.storage && row.kind !== 'audio') return null;
    let file: { bytes: Buffer; type: string } | null = null;
    try {
      file = await this.channel.client(c).download(row.mediaId!, MAX_FILE);
      if (!this.storage) return file;
      const { bytes, type } = file;
      const key = `${c.organizationId}/whatsapp/${row.id}`;
      await this.storage.put(key, bytes, type);
      await this.db.tenant(c.organizationId, (tx) => tx.whatsappMessage.update({ where: { id: row.id }, data: { mediaKey: key, mediaType: type, mediaSize: bytes.length } }));
    } catch (error) {
      // The message itself is safe. The inbox says that the file is missing.
      this.logger.warn({ messageId: row.id, err: (error as Error).message }, 'could not fetch a WhatsApp file');
      if (error instanceof MetaError) await this.channel.note(c, error);
    }
    return file;
  }

  private async status(c: WhatsappConnection, s: IncomingStatus, attempts: number) {
    const status = s.status.toUpperCase();
    if (!['SENT', 'DELIVERED', 'READ', 'FAILED'].includes(status)) return;
    await this.db.tenant(c.organizationId, async (tx) => {
      const row = await tx.whatsappMessage.findFirst({ where: { metaId: s.id, direction: 'OUT' } });
      if (!row) {
        // The report can be faster than our own note of the message. Later attempts find it.
        if (attempts < 4) throw new Error('status for a message that is not stored yet');
        return;
      }
      const billable = s.pricing?.billable ?? undefined;
      if (status === 'FAILED') {
        const e = s.errors?.[0];
        if (row.status === 'PENDING' || row.status === 'SENT') await tx.whatsappMessage.update({ where: { id: row.id }, data: { status: 'FAILED', errorCode: e?.code, errorText: (e?.error_data?.details ?? e?.title ?? '').slice(0, 500) } });
      } else {
        // Reports can arrive in the wrong order, and nothing goes back from read to delivered.
        const next = status as keyof typeof RANK, now = row.status in RANK ? RANK[row.status as keyof typeof RANK] : 9;
        await tx.whatsappMessage.update({ where: { id: row.id }, data: { ...(RANK[next] > now && { status: next }), isBillable: billable } });
      }
    });
  }

  // --- Answering ---

  async reply(job: Reply) {
    const { organizationId: orgId, conversationId } = job;
    const t = await this.db.tenant(orgId, (tx) => tx.whatsappConversation.findUnique({ where: { id: conversationId }, include: withThread }));
    if (!t || t.isClosed || t.number.connection.status === 'DISCONNECTED' || !(await this.switches.mayWork(orgId, 'whatsapp'))) return;
    // Only the newest message's job does anything. The others leave at once, so they never stand in its way.
    const newest = await this.db.tenant(orgId, (tx) => tx.whatsappMessage.findFirst({ where: { conversationId, direction: 'IN', kind: { notIn: SILENT } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } }));
    if (newest?.id !== job.messageId) return;
    const voices = await this.db.tenant(orgId, (tx) => tx.whatsappMessage.findMany({ where: { conversationId, direction: 'IN', kind: 'audio', text: '', createdAt: { gt: new Date(Date.now() - LEASE_MS) } }, select: { id: true } }));
    if (voices.length && (await this.redis.exists(...voices.map((v) => hearing(v.id))))) { await this.queue.add('reply', job, { delay: 1000 }); return; }
    // Never talks over someone: only one answer at a time, and it covers everything written so far.
    const { count } = await this.db.system.whatsappConversation.updateMany({ where: { id: conversationId, OR: [{ busyUntil: null }, { busyUntil: { lt: new Date() } }] }, data: { busyUntil: new Date(Date.now() + LEASE_MS) } });
    if (!count) { await this.queue.add('reply', job, { delay: 1500 }); return; }
    try { await this.answer(t, job); } finally { await this.db.system.whatsappConversation.updateMany({ where: { id: conversationId }, data: { busyUntil: null } }); }
  }

  private async answer(t: Thread, job: Reply) {
    const history = (await this.db.tenant(t.organizationId, (tx) => tx.whatsappMessage.findMany({ where: { conversationId: t.id, kind: { notIn: SILENT }, status: { not: 'FAILED' } }, orderBy: [{ sentAt: 'desc' }, { createdAt: 'desc' }], take: HISTORY }))).reverse();
    // By the time they were stored, not sent: a message may come in while the answer to the one before is being written.
    const written = history.filter((m) => m.direction === 'IN' && (!t.answeredUntil || m.createdAt > t.answeredUntil)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1));
    const lastIn = written.at(-1);
    if (!lastIn || lastIn.id !== job.messageId) return; // answered already, or a newer message has its own job
    // Noted before anything goes out, so a crash can cost an answer but never send one twice.
    const answered = { answeredUntil: lastIn.createdAt };

    const word = lastIn.kind === 'text' ? optWord(lastIn.text) : null;
    if (word === 'STOP') return void (await this.auto(t, STOPPED[/[\u0b80-\u0bff]/.test(lastIn.text) ? 'ta' : /[\u0d80-\u0dff]/.test(lastIn.text) ? 'si' : 'en'], answered));

    const settings = this.channel.settings(t.number);
    const open = isOpen(settings);
    if (settings.welcome && !(await this.db.tenant(t.organizationId, (tx) => tx.whatsappMessage.count({ where: { conversationId: t.id, direction: 'OUT' } })))) await this.auto(t, settings.welcome);

    const assistant = t.handler === 'AI' ? await this.assistant(t) : null;
    if (!assistant || !(settings.aiWhen === 'ALWAYS' || (settings.aiWhen === 'OPEN') === open)) {
      // Someone from the team is in the middle of it: no automatic texts, and no bell for every line.
      const attended = history.some((m) => m.author === 'PERSON' && m.sentAt.getTime() > Date.now() - 60 * MINUTE);
      if (!attended && !open && settings.away && (!t.awaySentAt || t.awaySentAt.getTime() < Date.now() - 12 * 60 * MINUTE)) await this.auto(t, settings.away, { awaySentAt: new Date() });
      // An assistant that only rests until opening time stays in charge of the conversation.
      return this.callPerson(t, null, !assistant, attended);
    }

    const recent = await this.db.tenant(t.organizationId, (tx) => tx.whatsappMessage.count({ where: { conversationId: t.id, author: 'AI', sentAt: { gte: new Date(Date.now() - 60 * MINUTE) } } }));
    if (recent >= MAX_REPLIES_PER_HOUR || (await this.spentToday(t)) >= BigInt(settings.dailyCredits) * 1000n) return this.callPerson(t, settings.handover);

    const client = this.channel.client(t.number.connection);
    await client.read(t.number.metaId, lastIn.metaId!, true).catch(() => undefined); // a courtesy, not worth failing for
    let result: { text: string; millicredits: bigint };
    try { result = await this.compose(t, assistant, history, written); } catch (error) {
      if (!(error instanceof AiError || error instanceof AppError)) throw error;
      const code = error.code;
      this.logger.error({ conversationId: t.id, code, err: error.message }, 'WhatsApp assistant could not answer');
      if (await this.redis.set(`wa:ai-failed:${t.organizationId}`, '1', 'EX', 3600, 'NX').catch(() => null)) await this.channel.notify(t.organizationId, 'whatsapp.manage', code === 'INSUFFICIENT_CREDITS' ? 'whatsapp.noCredits' : 'whatsapp.aiFailed', { number: t.number.displayNumber });
      return this.callPerson(t, settings.handover);
    }

    // While the model was writing, a person may have taken over. Then nothing is sent.
    const now = await this.db.tenant(t.organizationId, (tx) => tx.whatsappConversation.findUnique({ where: { id: t.id } }));
    if (now?.handler !== 'AI') return;
    await this.db.tenant(t.organizationId, (tx) => tx.whatsappConversation.update({ where: { id: t.id }, data: answered }));
    const wantsPerson = result.text.includes(HANDOVER);
    const text = toWhatsApp(result.text.replaceAll(HANDOVER, ''));
    let paid = result.millicredits;
    for (const part of text ? pieces(text) : []) {
      const { error } = await this.channel.deliver(t, { author: 'AI', kind: 'text', text: part, millicredits: paid }, (c, n, to) => c.text(n, to, part));
      paid = 0n;
      if (error) return this.callPerson(t, null);
    }
    if (wantsPerson) await this.callPerson(t, text ? null : settings.handover);
    // Handled by the assistant, so nobody has to look at it.
    else await this.db.tenant(t.organizationId, (tx) => tx.whatsappConversation.updateMany({ where: { id: t.id, handler: 'AI' }, data: { unread: 0, needsPerson: false } }));
  }

  private async spentToday(t: Thread): Promise<bigint> {
    const { _sum } = await this.db.tenant(t.organizationId, (tx) => tx.whatsappMessage.aggregate({ where: { conversation: { numberId: t.numberId }, sentAt: { gte: startOfDay(this.channel.settings(t.number).timezone) } }, _sum: { millicredits: true } }));
    return _sum.millicredits ?? 0n;
  }
  private async payer(organizationId: string, createdById: string | null) { return createdById ?? (await this.db.system.organizationMember.findFirstOrThrow({ where: { organizationId, role: { key: 'OWNER' } } })).userId; }

  private auto(t: Thread, text: string, changes = {}) { return this.channel.deliver(t, { author: 'AUTO', kind: 'text', text }, (c, n, to) => c.text(n, to, text), changes); }

  /** Marks the conversation for people and tells them, once until someone looks. */
  private async callPerson(t: Thread, say: string | null, takeOver = true, quiet = false) {
    if (say) await this.auto(t, say);
    const { count } = await this.db.system.whatsappConversation.updateMany({ where: { id: t.id, needsPerson: false }, data: { needsPerson: true } });
    if (takeOver) await this.db.system.whatsappConversation.updateMany({ where: { id: t.id }, data: { handler: 'PERSON' } });
    if (count && !quiet) await this.channel.notify(t.organizationId, 'whatsapp.use', 'whatsapp.needsPerson', { name: t.contact.name }, t.assignedToId);
  }

  /** The agent with its newest settings. Private ones never talk to customers. */
  private async assistant(t: Thread): Promise<Assistant | null> {
    if (!t.number.agentId) return null;
    return this.db.tenant(t.organizationId, async (tx) => {
      const agent = await tx.agent.findFirst({ where: { id: t.number.agentId!, visibility: 'WORKSPACE' } });
      const version = agent && (await tx.agentVersion.findUnique({ where: { agentId_number: { agentId: agent.id, number: agent.version } } }));
      if (!version) return null;
      const config = agentConfigSchema.parse(version.config);
      const model = await tx.aiModel.findFirst({ where: { id: config.modelId, isEnabled: true, removedAt: null } });
      return model && { name: agent.name, config, model };
    });
  }

  /**
   * One question to the model. The agent's tools are deliberately not available here: strangers write to this
   * number, so it can only read shared documents and talk. Nothing it says can change or send anything else.
   */
  private async compose(t: Thread, a: Assistant, history: WhatsappMessage[], written: WhatsappMessage[]) {
    const orgId = t.organizationId;
    const question = written.map((m) => m.text).filter(Boolean).join('\n').slice(0, 2000);
    const found = a.config.knowledgeBaseIds.length && question
      ? await this.knowledge.retrieve(orgId, question, { knowledgeBaseIds: a.config.knowledgeBaseIds, userId: NOBODY, limit: 6 }) : { passages: [], calls: [] };
    const org = await this.db.system.organization.findUniqueOrThrow({ where: { id: orgId } });
    const system = customerPrompt({
      agent: a.name, business: org.name, config: a.config, place: 'on WhatsApp', handover: 'tell the customer that a colleague will reply here', passages: found.passages,
      about: `Today is ${new Date().toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short', timeZone: this.channel.settings(t.number).timezone })}. The customer's name on WhatsApp is ${JSON.stringify(t.contact.name)}.`,
    });

    const pictures = new Map<string, { data: Uint8Array; mimeType: string }>();
    if (a.model.vision && this.storage) for (const m of written.filter((x) => x.kind === 'image' && x.mediaKey).slice(-3)) { const p = await this.storage.get(m.mediaKey!).then(forProvider).catch(() => null); if (p) pictures.set(m.id, p); }
    const recent = history.filter((m) => m.sentAt.getTime() > Date.now() - 3 * 24 * 60 * MINUTE);
    const messages: ChatMessage[] = [{ role: 'system', content: [{ type: 'text', text: system }] }, ...[...recent.filter((m) => !written.includes(m)), ...written].map((m): ChatMessage => {
      const picture = pictures.get(m.id);
      return m.direction === 'OUT' ? { role: 'assistant', content: [{ type: 'text', text: m.text || `[${m.kind}]` }] } : { role: 'user', content: [{ type: 'text', text: spoken(m, !!picture) }, ...(picture ? [{ type: 'image' as const, mimeType: picture.mimeType, data: picture.data }] : [])] };
    })];
    const payer = await this.payer(orgId, t.number.connection.createdById);
    return this.text.complete({ organizationId: orgId, userId: payer, module: 'whatsapp', requestId: `wa-${written.at(-1)!.id}`, model: a.model, messages, maxOutput: 900, temperature: a.config.temperature ?? undefined, endUser: t.contactId, extra: found.calls });
  }

  // --- What was left behind ---

  async sweep(now = Date.now()) {
    const ago = (ms: number) => new Date(now - ms);
    const events = await this.db.system.whatsappWebhookEvent.findMany({ where: { processedAt: null, attempts: { lt: 10 }, createdAt: { lt: ago(MINUTE), gt: ago(24 * 60 * MINUTE) } }, take: 200, orderBy: { createdAt: 'asc' }, select: { id: true, attempts: true } });
    for (const e of events) await this.queue.add('event', { eventId: e.id }, { jobId: `${e.id}-${e.attempts}` });
    // A restart in the middle of an answer: the customer still waits.
    const waiting = await this.db.system.$queryRaw<{ organization_id: string; conversation_id: string; id: string }[]>`
      SELECT m.organization_id, m.conversation_id, m.id FROM whatsapp_conversations c
      JOIN LATERAL (SELECT * FROM whatsapp_messages x WHERE x.conversation_id = c.id AND x.kind NOT IN ('system', 'reaction', 'unsupported', 'sticker') AND x.status <> 'FAILED' ORDER BY x.sent_at DESC, x.created_at DESC LIMIT 1) m ON true
      WHERE c.handler = 'AI' AND NOT c.is_closed AND NOT c.needs_person AND m.direction = 'IN' AND (c.answered_until IS NULL OR m.created_at > c.answered_until) AND m.created_at < ${ago(2 * MINUTE)} AND m.created_at > ${ago(60 * MINUTE)} AND (c.busy_until IS NULL OR c.busy_until < now()) LIMIT 100`;
    for (const w of waiting) await this.queue.add('reply', { organizationId: w.organization_id, conversationId: w.conversation_id, messageId: w.id }, { jobId: `reply-${w.id}-${Math.floor(now / (5 * MINUTE))}` });
    const stuck = await this.db.system.whatsappMessage.updateMany({ where: { status: 'PENDING', createdAt: { lt: ago(10 * MINUTE) } }, data: { status: 'FAILED', errorText: 'Interrupted. It may or may not have been sent.' } });
    const old = await this.db.system.whatsappWebhookEvent.deleteMany({ where: { createdAt: { lt: ago(7 * 24 * 60 * MINUTE) } } });
    return { events: events.length, waiting: waiting.length, stuck: stuck.count, old: old.count };
  }
}

const hearing = (messageId: string) => `wa:hearing:${messageId}`;
const same = (a: string, b: string) => { const x = Buffer.from(sha256(a)), y = Buffer.from(sha256(b)); return timingSafeEqual(x, y); };
const later = (a: Date | null, b: Date) => (a && a > b ? a : b);
/** How a message reads to a model that cannot open everything. */
const spoken = (m: WhatsappMessage, seen: boolean) =>
  m.kind === 'text' ? m.text : m.kind === 'audio' && m.text ? `[A voice message, written down by a computer, so some words may be wrong. If it makes no sense, ask.] ${m.text}` : [{ image: seen ? '[picture]' : '[The customer sent a picture that you cannot see. Ask what it shows.]', audio: '[The customer sent a voice message. You could not understand it. Ask them to write instead.]', video: '[The customer sent a video that you cannot watch.]', document: `[The customer sent a file${m.mediaName ? ` named ${JSON.stringify(m.mediaName)}` : ''} that you cannot open.]`, location: '[location]' }[m.kind] ?? '[message]', m.text].filter(Boolean).join(' ');
/** WhatsApp takes 4,096 letters at a time. */
function pieces(text: string): string[] {
  const out: string[] = [];
  for (let rest = text; rest; ) {
    if (rest.length <= 4000) { out.push(rest); break; }
    const cut = Math.max(rest.lastIndexOf('\n', 4000), rest.lastIndexOf('. ', 4000) + 1);
    out.push(rest.slice(0, cut > 1000 ? cut : 4000).trim());
    rest = rest.slice(cut > 1000 ? cut : 4000).trim();
  }
  return out.slice(0, 3);
}
