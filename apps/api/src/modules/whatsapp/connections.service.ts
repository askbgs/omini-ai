import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type WhatsappConnection } from '@omniai/database';
import { MILLICREDITS, type waConnectSchema, type WaConnectionItem, type WaNumberItem, type WaSettings, type waTemplateSchema, type WaTemplateItem } from '@omniai/shared';
import { randomToken, type Env } from '@omniai/shared/server';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type { OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV, LOGGER } from '../../common/infra.module.js';
import { PlansService } from '../billing/plans.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ChannelService } from './channel.service.js';
import { MetaError } from './meta.js';

const MAX_CONNECTIONS = 5;
export const startOfDay = (timezone: string, now = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, Number(x.value)]));
  return new Date(Math.floor(now.getTime() / 1000) * 1000 - ((p.hour! * 60 + p.minute!) * 60 + p.second!) * 1000);
};
/** Meta's refusals become answers the interface can explain, with Meta's own words beside them. */
export const explained = (error: unknown): never => {
  if (!(error instanceof MetaError)) throw error;
  throw new AppError(error.problem === 'WA_UNREACHABLE' ? 503 : 409, error.problem, [{ field: 'meta', message: error.message }]);
};

@Injectable()
export class ConnectionsService {
  constructor(private readonly db: Database, private readonly channel: ChannelService, private readonly audit: AuditService, private readonly plans: PlansService, @Inject(ENV) private readonly env: Env, @Inject(LOGGER) private readonly logger: Logger) {}

  private get webhookBase() { return `${this.env.APP_URL}/api/v1/whatsapp/webhook/`; }

  async list(ctx: OrgContext): Promise<WaConnectionItem[]> {
    const rows = await this.db.tenant(ctx.org.id, (tx) => tx.whatsappConnection.findMany({ where: { status: { not: 'DISCONNECTED' } }, orderBy: { createdAt: 'asc' } }));
    const numbers = await this.numbers(ctx);
    return rows.map((c) => ({
      id: c.id, name: c.name, wabaId: c.wabaId, status: c.status, lastError: c.lastError, tokenExpiresAt: c.tokenExpiresAt?.toISOString() ?? null, lastWebhookAt: c.lastWebhookAt?.toISOString() ?? null,
      webhookUrl: this.webhookBase + c.id, verifyToken: this.channel.unseal(c.id, 'verify', c.verifyToken), numbers: numbers.filter((n) => n.connectionId === c.id),
    }));
  }

  numbers(ctx: OrgContext): Promise<WaNumberItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const rows = await tx.whatsappPhoneNumber.findMany({ where: { connection: { status: { not: 'DISCONNECTED' } } }, include: { agent: { select: { name: true } } }, orderBy: { createdAt: 'asc' } });
      return Promise.all(rows.map(async (n) => {
        const settings = this.channel.settings(n);
        const spent = await tx.whatsappMessage.aggregate({ where: { conversation: { numberId: n.id }, sentAt: { gte: startOfDay(settings.timezone) } }, _sum: { millicredits: true } });
        return { id: n.id, connectionId: n.connectionId, displayNumber: n.displayNumber, name: n.name, quality: n.quality, isRegistered: n.isRegistered, agentId: n.agentId, agentName: n.agent?.name ?? null, settings, creditsToday: Number(spent._sum.millicredits ?? 0n) / MILLICREDITS };
      }));
    });
  }

  /** From a token and a secret to a working connection: finds the account and its numbers, and tells Meta where to deliver. */
  async connect(ctx: OrgContext, input: z.output<typeof waConnectSchema>): Promise<{ id: string }> {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const live = await tx.whatsappConnection.findMany({ where: { status: { not: 'DISCONNECTED' } }, select: { wabaId: true } });
      // New keys for a connected account always work.
      if (!live.length || !live.some((c) => c.wabaId === input.wabaId)) await this.plans.assertRoom(tx, ctx, 'maxWhatsapp', live.length);
    });
    const client = this.channel.fresh(input.accessToken, input.appSecret);
    const { appId, expiresAt, accounts } = await client.inspect().catch(explained);
    const wabaId = input.wabaId || (accounts.length === 1 ? accounts[0]! : '');
    if (!wabaId) throw new AppError(409, 'WA_ACCOUNT_UNKNOWN', accounts.map((message) => ({ field: 'wabaId', message })));
    const [account, numbers, current] = await Promise.all([client.account(wabaId), client.numbers(wabaId), client.currentWebhook(appId, wabaId)]).catch(explained);
    const ours = (url: string | null) => !!url?.startsWith(this.webhookBase);
    const receiver = current.account ?? current.app;
    if (receiver && !ours(receiver) && !input.replace) throw new AppError(409, 'WA_WEBHOOK_TAKEN', [{ field: 'replace', message: safeHost(receiver) }]);

    const taken = await this.db.system.whatsappConnection.findFirst({ where: { wabaId, status: { not: 'DISCONNECTED' }, organizationId: { not: ctx.org.id } } });
    if (taken) throw new AppError(409, 'WA_ACCOUNT_IN_USE');
    const before = await this.db.tenant(ctx.org.id, (tx) => tx.whatsappConnection.findFirst({ where: { wabaId }, orderBy: { createdAt: 'desc' } }));
    const id = before?.id ?? randomUUID();
    const verifyToken = randomToken();
    const secrets = { accessToken: this.channel.seal(id, 'token', input.accessToken), appSecret: this.channel.seal(id, 'secret', input.appSecret), verifyToken: this.channel.seal(id, 'verify', verifyToken) };
    // Stored first, because Meta calls the webhook while we are still asking.
    await this.db.tenant(ctx.org.id, async (tx) => {
      if (!before && (await tx.whatsappConnection.count({ where: { status: { not: 'DISCONNECTED' } } })) >= MAX_CONNECTIONS) throw new AppError(409, 'LIMIT_REACHED');
      const data = { ...secrets, name: account.name, appId, tokenExpiresAt: expiresAt, status: 'PENDING' as const, lastError: null };
      await tx.whatsappConnection.upsert({ where: { id }, create: { ...data, id, organizationId: ctx.org.id, createdById: ctx.user.id, wabaId }, update: data });
    }).catch((e: unknown) => { throw e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' ? new AppError(409, 'WA_ACCOUNT_IN_USE') : e; });
    try {
      await client.subscribe(appId, wabaId, { url: this.webhookBase + id, verifyToken }, !!current.app);
    } catch (error) {
      await this.db.tenant(ctx.org.id, async (tx) => { if (before) await tx.whatsappConnection.update({ where: { id }, data: { status: 'DISCONNECTED', accessToken: null, appSecret: null } }); else await tx.whatsappConnection.delete({ where: { id } }); });
      const e = error as MetaError;
      this.logger.warn({ requestId: ctx.requestId, code: e.code, err: e.message }, 'could not set up the WhatsApp webhook');
      throw new AppError(409, 'WA_WEBHOOK_FAILED', [{ field: 'meta', message: e.message }]);
    }
    await this.db.tenant(ctx.org.id, async (tx) => {
      await tx.whatsappConnection.update({ where: { id }, data: { status: 'CONNECTED' } });
      await this.saveNumbers(tx, ctx.org.id, id, numbers);
      await this.audit.record(tx, ctx, 'whatsapp.connected', ctx.org.id, { name: account.name });
    });
    await this.syncTemplates(ctx, id).catch((e: Error) => this.logger.warn({ requestId: ctx.requestId, err: e.message }, 'could not load WhatsApp templates'));
    return { id };
  }

  private async saveNumbers(tx: Parameters<Parameters<Database['tenant']>[1]>[0], organizationId: string, connectionId: string, numbers: { id: string; display_phone_number: string; verified_name: string; quality_rating?: string | null; platform_type?: string | null }[]) {
    for (const n of numbers) {
      const data = { displayNumber: n.display_phone_number, name: n.verified_name || n.display_phone_number, quality: n.quality_rating ?? null, isRegistered: n.platform_type === 'CLOUD_API' };
      await tx.whatsappPhoneNumber.upsert({ where: { connectionId_metaId: { connectionId, metaId: n.id } }, create: { ...data, organizationId, connectionId, metaId: n.id }, update: data });
    }
  }

  /** Asks Meta again for numbers, quality and templates. Also the way back after a problem was solved at Meta. */
  async refresh(ctx: OrgContext, id: string) {
    const c = await this.connection(ctx, id);
    const client = this.channel.client(c);
    const numbers = await client.numbers(c.wabaId).catch(async (e: unknown) => { if (e instanceof MetaError) await this.channel.note(c, e); return explained(e); });
    await this.db.tenant(ctx.org.id, async (tx) => {
      await this.saveNumbers(tx, ctx.org.id, id, numbers);
      await tx.whatsappConnection.update({ where: { id }, data: { status: 'CONNECTED', lastError: null } });
    });
    await this.syncTemplates(ctx, id);
  }

  /** Forgets the keys at once. The conversations stay readable unless the person asks to delete them. */
  async disconnect(ctx: OrgContext, id: string, deleteHistory: boolean) {
    const c = await this.connection(ctx, id);
    try {
      const client = this.channel.client(c);
      const { app } = await client.currentWebhook(c.appId, c.wabaId);
      await client.unsubscribe(c.wabaId, !!app && !app.startsWith(this.webhookBase));
    } catch (error) {
      // A withdrawn token must not keep anyone from disconnecting.
      this.logger.warn({ requestId: ctx.requestId, err: (error as Error).message }, 'could not unsubscribe from WhatsApp');
    }
    await this.db.tenant(ctx.org.id, async (tx) => {
      if (deleteHistory) await tx.whatsappConnection.delete({ where: { id } });
      else await tx.whatsappConnection.update({ where: { id }, data: { status: 'DISCONNECTED', accessToken: null, appSecret: null, lastError: null } });
      await this.audit.record(tx, ctx, 'whatsapp.disconnected', ctx.org.id, { name: c.name });
    });
  }

  /** The six digits are the number's own two-step PIN at Meta. They are passed on and not kept. */
  async register(ctx: OrgContext, numberId: string, pin: string) {
    const n = await this.db.tenant(ctx.org.id, (tx) => tx.whatsappPhoneNumber.findUnique({ where: { id: numberId }, include: { connection: true } }));
    if (!n) throw new AppError(404, 'NOT_FOUND');
    await this.channel.client(n.connection).register(n.metaId, pin).catch(explained);
    await this.db.tenant(ctx.org.id, (tx) => tx.whatsappPhoneNumber.update({ where: { id: numberId }, data: { isRegistered: true } }));
  }

  async updateNumber(ctx: OrgContext, id: string, input: { agentId: string | null; settings: WaSettings }) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const n = await tx.whatsappPhoneNumber.findUnique({ where: { id } });
      if (!n) throw new AppError(404, 'NOT_FOUND');
      // Customers talk to it, so it must be an agent the whole workspace can see.
      if (input.agentId && !(await tx.agent.findFirst({ where: { id: input.agentId, visibility: 'WORKSPACE' } }))) throw new AppError(400, 'VALIDATION_FAILED', [{ field: 'agentId', message: 'invalid' }]);
      await tx.whatsappPhoneNumber.update({ where: { id }, data: { agentId: input.agentId, settings: input.settings as unknown as Prisma.InputJsonValue } });
      // Nobody is in the middle of these, so the new assistant can take them.
      if (input.agentId && !n.agentId) await tx.whatsappConversation.updateMany({ where: { numberId: id, assignedToId: null, needsPerson: false }, data: { handler: 'AI' } });
      if (!input.agentId) await tx.whatsappConversation.updateMany({ where: { numberId: id }, data: { handler: 'PERSON' } });
      await this.audit.record(tx, ctx, 'whatsapp.number_changed', ctx.org.id, { number: n.displayNumber });
    });
  }

  // --- Templates ---

  async templates(ctx: OrgContext): Promise<WaTemplateItem[]> {
    const rows = await this.db.tenant(ctx.org.id, (tx) => tx.whatsappTemplate.findMany({ where: { connection: { status: { not: 'DISCONNECTED' } } }, orderBy: [{ name: 'asc' }, { language: 'asc' }] }));
    return rows.map(templateItem);
  }

  async syncTemplates(ctx: OrgContext, connectionId: string) {
    const c = await this.connection(ctx, connectionId);
    const found = await this.channel.client(c).templates(c.wabaId).catch(explained);
    await this.db.tenant(ctx.org.id, async (tx) => {
      for (const t of found) {
        const data = { name: t.name, language: t.language, category: t.category, status: t.status, reason: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null, components: t.components as unknown as Prisma.InputJsonValue };
        await tx.whatsappTemplate.upsert({ where: { connectionId_metaId: { connectionId, metaId: t.id } }, create: { ...data, organizationId: ctx.org.id, connectionId, metaId: t.id }, update: data });
      }
      await tx.whatsappTemplate.deleteMany({ where: { connectionId, metaId: { notIn: found.map((t) => t.id) } } });
    });
  }

  async createTemplate(ctx: OrgContext, input: z.output<typeof waTemplateSchema>) {
    const c = await this.connection(ctx, input.connectionId);
    await this.channel.client(c).createTemplate(c.wabaId, input).catch(explained);
    await this.syncTemplates(ctx, c.id);
  }

  private async connection(ctx: OrgContext, id: string): Promise<WhatsappConnection> {
    const c = await this.db.tenant(ctx.org.id, (tx) => tx.whatsappConnection.findFirst({ where: { id, status: { not: 'DISCONNECTED' } } }));
    if (!c) throw new AppError(404, 'NOT_FOUND');
    return c;
  }
}

const safeHost = (url: string) => { try { return new URL(url).host; } catch { return url.slice(0, 80); } };

type Component = { type: string; text?: string | null; format?: string | null; buttons?: { type?: string; url?: string }[] };
export function templateItem(t: { id: string; connectionId: string; name: string; language: string; category: string; status: string; reason: string | null; components: Prisma.JsonValue }): WaTemplateItem {
  const part = (type: string) => (t.components as unknown as Component[]).find((c) => c.type.toUpperCase() === type);
  const header = part('HEADER'), body = part('BODY')?.text ?? '', blanks = new Set(body.match(/\{\{[^}]+\}\}/g) ?? []);
  // Only what this app can fill in completely is offered for sending.
  const simple = (!header || ((header.format ?? 'TEXT') === 'TEXT' && !/\{\{/.test(header.text ?? ''))) && [...blanks].every((b) => /^\{\{\d+\}\}$/.test(b)) && !part('BUTTONS')?.buttons?.some((b) => /\{\{/.test(b.url ?? '') || ['COPY_CODE', 'OTP', 'FLOW'].includes(b.type ?? '')) && !part('CAROUSEL') && t.category !== 'AUTHENTICATION';
  return { id: t.id, connectionId: t.connectionId, name: t.name, language: t.language, category: t.category, status: t.status, reason: t.reason, header: header?.text ?? (header?.format ?? null), body, footer: part('FOOTER')?.text ?? null, blanks: blanks.size, sendable: simple && t.status === 'APPROVED' };
}
