import { Inject, Injectable } from '@nestjs/common';
import { decryptSecret, encryptSecret } from '@omniai/ai';
import type { Prisma, WhatsappConnection, WhatsappContact, WhatsappConversation, WhatsappMessage, WhatsappPhoneNumber } from '@omniai/database';
import { waSettingsSchema, type WaSettings } from '@omniai/shared';
import type { Env } from '@omniai/shared/server';
import type { Logger } from 'pino';
import { AppError } from '../../common/errors.js';
import { Database, ENV, LOGGER } from '../../common/infra.module.js';
import { MetaClient, MetaError, type Recipient } from './meta.js';

export const WINDOW_MS = 24 * 3_600_000;
export type Number_ = WhatsappPhoneNumber & { connection: WhatsappConnection };
export type Thread = WhatsappConversation & { contact: WhatsappContact; number: Number_ };
export const withThread = { contact: true, number: { include: { connection: true } } } as const;
type Outgoing = Pick<Prisma.WhatsappMessageUncheckedCreateInput, 'author' | 'userId' | 'kind' | 'text' | 'templateName' | 'mediaKey' | 'mediaType' | 'mediaName' | 'mediaSize' | 'millicredits'>;

/** The way out to WhatsApp: opens the stored credentials, sends, and writes down what happened. */
@Injectable()
export class ChannelService {
  constructor(private readonly db: Database, @Inject(ENV) private readonly env: Env, @Inject(LOGGER) private readonly logger: Logger) {}

  private key() {
    if (!this.env.AI_ENCRYPTION_KEY) throw new AppError(503, 'ENCRYPTION_NOT_CONFIGURED');
    return this.env.AI_ENCRYPTION_KEY;
  }
  /** Each value is tied to its connection and its field, so it is useless anywhere else. */
  seal(connectionId: string, field: string, value: string) { return encryptSecret(value, this.key(), `whatsapp:${connectionId}:${field}`); }
  unseal(connectionId: string, field: string, value: string) { return decryptSecret(value, this.key(), `whatsapp:${connectionId}:${field}`); }

  fresh(token: string, secret: string) { return new MetaClient(this.env.META_GRAPH_URL, { token, secret }); }
  client(c: WhatsappConnection): MetaClient {
    if (!c.accessToken || !c.appSecret) throw new AppError(409, 'WA_NOT_CONNECTED');
    return this.fresh(this.unseal(c.id, 'token', c.accessToken), this.unseal(c.id, 'secret', c.appSecret));
  }

  settings(n: WhatsappPhoneNumber): WaSettings { return waSettingsSchema.parse(n.settings); }

  windowOpen(t: Pick<WhatsappConversation, 'lastCustomerAt'>, now = Date.now()) { return !!t.lastCustomerAt && t.lastCustomerAt.getTime() + WINDOW_MS > now; }

  /**
   * Written down before it is sent, so a crash in between can never send it twice.
   * A refusal is stored with the message and returned, not thrown.
   */
  async deliver(t: Thread, out: Outgoing, send: (client: MetaClient, numberId: string, to: Recipient) => Promise<string>, changes: Prisma.WhatsappConversationUncheckedUpdateInput = {}): Promise<{ message: WhatsappMessage; error: MetaError | null }> {
    const client = this.client(t.number.connection);
    const orgId = t.organizationId;
    const row = await this.db.tenant(orgId, async (tx) => {
      const message = await tx.whatsappMessage.create({ data: { ...out, organizationId: orgId, conversationId: t.id, direction: 'OUT', status: 'PENDING' } });
      await tx.whatsappConversation.update({ where: { id: t.id }, data: { preview: (out.text || out.mediaName || out.kind).slice(0, 200), lastMessageAt: message.sentAt, ...changes } });
      return message;
    });
    try {
      const metaId = await send(client, t.number.metaId, { phone: t.contact.phone, userId: t.contact.waUserId });
      // A status report may already have come in and moved the message on.
      return { message: await this.db.tenant(orgId, (tx) => tx.whatsappMessage.update({ where: { id: row.id }, data: { metaId, status: 'SENT' } })), error: null };
    } catch (thrown) {
      const error = thrown instanceof MetaError ? thrown : new MetaError('WA_UNREACHABLE', (thrown as Error).message);
      this.logger.warn({ conversationId: t.id, problem: error.problem, code: error.code, err: error.message }, 'WhatsApp message not sent');
      await this.note(t.number.connection, error);
      return { message: await this.db.tenant(orgId, (tx) => tx.whatsappMessage.update({ where: { id: row.id }, data: { status: 'FAILED', errorCode: error.code, errorText: error.message.slice(0, 500) } })), error };
    }
  }

  /** A token that stopped working concerns everyone who manages the connection, once. */
  async note(c: WhatsappConnection, error: MetaError) {
    if (error.problem !== 'WA_TOKEN_INVALID') return;
    const { count } = await this.db.system.whatsappConnection.updateMany({ where: { id: c.id, status: 'CONNECTED' }, data: { status: 'ERROR', lastError: error.message.slice(0, 500) } });
    if (count) await this.notify(c.organizationId, 'whatsapp.manage', 'whatsapp.disconnected', { name: c.name });
  }

  async notify(organizationId: string, permission: 'whatsapp.use' | 'whatsapp.manage', type: string, params: Record<string, string>, onlyUserId?: string | null) {
    const members = await this.db.system.organizationMember.findMany({ where: { organizationId, ...(onlyUserId && { userId: onlyUserId }), role: { permissions: { some: { permissionKey: permission } } } }, select: { userId: true }, take: 200 });
    if (members.length) await this.db.system.notification.createMany({ data: members.map(({ userId }) => ({ userId, type, params })) });
    else if (onlyUserId) await this.notify(organizationId, permission, type, params);
  }
}
