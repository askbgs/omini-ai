import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AiError, type ChatMessage } from '@omniai/ai';
import type { Agent, AgentShare, AiModel, Organization, Prisma, Tx, VisitorChat, VisitorMessage } from '@omniai/database';
import {
  agentConfigSchema, MILLICREDITS, shareSettingsSchema, type AgentAvatar, type AgentConfig, type AgentShareState, type PublicAgent, type ShareSettings, type VisitorChatItem, type VisitorLine, type VisitorReply,
} from '@omniai/shared';
import { randomToken, sha256, type Env } from '@omniai/shared/server';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { OrgContext, RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV, LOGGER, REDIS } from '../../common/infra.module.js';
import { customerPrompt, HANDOVER } from '../agents/customer-prompt.js';
import { TextService } from '../ai/text.service.js';
import { AuditService } from '../audit/audit.service.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { Switchboard } from '../platform/switchboard.js';
import { startOfDay } from '../whatsapp/connections.service.js';

const NOBODY = '00000000-0000-0000-0000-000000000000';
const PER_HOUR = 30, PER_CHAT = 200, HISTORY = 20, PAGE = 30;
const ZONE = 'Asia/Colombo';
type Live = AgentShare & { agent: Agent; organization: Organization; settings_: ShareSettings };
interface Visit { token?: string | null; source: string }

/**
 * Agents that customers talk to, by link or on the website of the business. Strangers are never trusted: the agent gets none of its
 * tools here, reads only documents that the whole workspace shares, and stops at a daily limit, because the workspace pays.
 */
@Injectable()
export class VisitorsService {
  constructor(
    private readonly db: Database, private readonly text: TextService, private readonly knowledge: KnowledgeService, private readonly audit: AuditService, private readonly switches: Switchboard,
    @Inject(ENV) private readonly env: Env, @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  // --- For the workspace ---

  state(ctx: OrgContext, agentId: string): Promise<AgentShareState> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const agent = await this.agent(tx, ctx, agentId), share = agent.share;
      if (!share) return { share: null, chats30: 0, credits30: 0, creditsToday: 0, waiting: 0 };
      const month = new Date(Date.now() - 30 * 86_400_000);
      const [chats30, spent, today, waiting] = await Promise.all([
        tx.visitorChat.count({ where: { shareId: share.id, createdAt: { gte: month } } }),
        tx.visitorMessage.aggregate({ where: { chat: { shareId: share.id }, createdAt: { gte: month } }, _sum: { millicredits: true } }),
        this.today(tx, share.id), tx.visitorChat.count({ where: { shareId: share.id, needsPerson: true } }),
      ]);
      return {
        share: { key: share.key, url: `${this.env.APP_URL}/a/${share.key}`, script: `${this.env.APP_URL}/w/${share.key}.js`, isOn: share.isOn && agent.visibility === 'WORKSPACE', settings: shareSettingsSchema.parse(share.settings) },
        chats30, credits30: Number(spent._sum.millicredits ?? 0n) / MILLICREDITS, creditsToday: Number(today) / MILLICREDITS, waiting,
      };
    });
  }

  async save(ctx: OrgContext, agentId: string, input: { isOn: boolean; settings: ShareSettings }) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const agent = await this.agent(tx, ctx, agentId);
      // The key stays the same for good: it is printed on posters and stands in the pages of others.
      await tx.agentShare.upsert({
        where: { agentId }, create: { organizationId: ctx.org.id, agentId, createdById: ctx.user.id, key: randomBytes(12).toString('base64url'), isOn: input.isOn, settings: input.settings as unknown as Prisma.InputJsonValue },
        update: { isOn: input.isOn, settings: input.settings as unknown as Prisma.InputJsonValue },
      });
      // What the whole world may see, colleagues may see too.
      if (input.isOn && agent.visibility === 'PRIVATE') await tx.agent.update({ where: { id: agentId }, data: { visibility: 'WORKSPACE' } });
      const before = !!agent.share?.isOn && agent.visibility === 'WORKSPACE';
      if (before !== input.isOn) await this.audit.record(tx, ctx, input.isOn ? 'agent.shared' : 'agent.unshared', ctx.org.id, { name: agent.name });
    });
  }

  chats(ctx: OrgContext, agentId: string, q: { waiting?: 'true'; before?: string }): Promise<VisitorChatItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const { share } = await this.agent(tx, ctx, agentId);
      if (!share) return [];
      const rows = await tx.visitorChat.findMany({ where: { shareId: share.id, ...(q.waiting && { needsPerson: true }), ...(q.before && { lastMessageAt: { lt: new Date(q.before) } }) }, orderBy: [{ lastMessageAt: 'desc' }, { id: 'asc' }], take: PAGE });
      const sums = await tx.visitorMessage.groupBy({ by: ['chatId'], where: { chatId: { in: rows.map((r) => r.id) } }, _count: true, _sum: { millicredits: true } }), of = new Map(sums.map((s) => [s.chatId, s]));
      return rows.map((c) => ({ id: c.id, name: c.name, contact: c.contact, note: c.note, needsPerson: c.needsPerson, preview: c.preview, source: c.source, lastMessageAt: c.lastMessageAt.toISOString(), messages: of.get(c.id)?._count ?? 0, credits: Number(of.get(c.id)?._sum.millicredits ?? 0n) / MILLICREDITS }));
    });
  }

  messages(ctx: OrgContext, agentId: string, chatId: string): Promise<VisitorLine[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const chat = await this.chat(tx, ctx, agentId, chatId);
      return (await tx.visitorMessage.findMany({ where: { chatId: chat.id }, orderBy: { createdAt: 'asc' }, take: 1000 })).map(line);
    });
  }

  async done(ctx: OrgContext, agentId: string, chatId: string) {
    await this.db.tenant(ctx.org.id, async (tx) => { await tx.visitorChat.update({ where: { id: (await this.chat(tx, ctx, agentId, chatId)).id }, data: { needsPerson: false } }); });
  }

  async remove(ctx: OrgContext, agentId: string, chatId: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      await tx.visitorChat.delete({ where: { id: (await this.chat(tx, ctx, agentId, chatId)).id } });
      await this.audit.record(tx, ctx, 'agent.visitor_removed', ctx.org.id);
    });
  }

  private async agent(tx: Tx, ctx: OrgContext, id: string) {
    const agent = await tx.agent.findFirst({ where: { id, ownerId: null, OR: [{ visibility: 'WORKSPACE' }, { createdById: ctx.user.id }] }, include: { share: true } });
    if (!agent) throw new AppError(404, 'NOT_FOUND');
    return agent;
  }
  private async chat(tx: Tx, ctx: OrgContext, agentId: string, chatId: string) {
    const { share } = await this.agent(tx, ctx, agentId), chat = share && (await tx.visitorChat.findFirst({ where: { id: chatId, shareId: share.id } }));
    if (!chat) throw new AppError(404, 'NOT_FOUND');
    return chat;
  }

  // --- For visitors ---

  async open(key: string): Promise<PublicAgent> {
    const { agent, organization, settings_: s } = await this.live(key);
    return { name: agent.name, description: agent.description, avatar: agent.avatar as AgentAvatar, business: organization.name, greeting: s.greeting, suggestions: s.suggestions, color: s.color, askContact: s.askContact, domains: s.domains };
  }

  async history(key: string, token: string | undefined): Promise<VisitorLine[]> {
    const share = await this.live(key), chat = await this.known(share, token);
    return chat ? (await this.db.tenant(share.organizationId, (tx) => tx.visitorMessage.findMany({ where: { chatId: chat.id }, orderBy: { createdAt: 'desc' }, take: 100 }))).reverse().map(line) : [];
  }

  async write(ctx: RequestContext, key: string, input: Visit & { text: string }): Promise<VisitorReply> {
    const share = await this.live(key), { chat, token } = await this.enter(share, input), lock = `visitor:${chat.id}`;
    // One answer at a time. Free again by itself if the process dies.
    if (!(await this.redis.set(lock, '1', 'EX', 120, 'NX'))) throw new AppError(409, 'AGENT_BUSY');
    try {
      const within = this.db.tenant.bind(this.db, share.organizationId) as <T>(run: (tx: Tx) => Promise<T>) => Promise<T>;
      const [hour, all, today] = await within((tx) => Promise.all([
        tx.visitorMessage.count({ where: { chatId: chat.id, fromVisitor: true, createdAt: { gte: new Date(Date.now() - 3_600_000) } } }), tx.visitorMessage.count({ where: { chatId: chat.id } }), this.today(tx, share.id),
      ]));
      if (hour >= PER_HOUR || all >= PER_CHAT) throw new AppError(429, 'VISITOR_LIMIT');
      await within((tx) => this.say(tx, chat, true, input.text));
      if (today >= BigInt(share.settings_.dailyCredits) * BigInt(MILLICREDITS)) { await this.trouble(share, 'agents.visitorLimit'); return { token, reply: null, needsPerson: true }; }
      let answer: { text: string; millicredits: bigint };
      try { answer = await this.compose(ctx, share, chat); } catch (error) {
        if (!(error instanceof AiError || error instanceof AppError)) throw error;
        this.logger.error({ requestId: ctx.requestId, shareId: share.id, code: error.code, err: error.message }, 'shared agent could not answer');
        await this.trouble(share, error.code === 'INSUFFICIENT_CREDITS' ? 'agents.visitorCredits' : 'agents.visitorFailed');
        return { token, reply: null, needsPerson: true };
      }
      const needsPerson = answer.text.includes(HANDOVER), text = answer.text.replaceAll(HANDOVER, '').trim();
      // Paid even if nothing but the sign for a person came back.
      const row = await within((tx) => this.say(tx, chat, false, text || '…', answer.millicredits));
      return { token, reply: line(row), needsPerson };
    } finally { await this.redis.del(lock).catch(() => undefined); }
  }

  /** Name and number, so that a person can call back. */
  async contact(key: string, input: Visit & { name: string; contact: string; note: string }): Promise<{ token: string }> {
    const share = await this.live(key);
    if (!share.settings_.askContact) throw new AppError(404, 'NOT_FOUND');
    const { chat, token } = await this.enter(share, input);
    const again = chat.needsPerson && chat.contact === input.contact;
    await this.db.tenant(share.organizationId, (tx) => tx.visitorChat.update({ where: { id: chat.id }, data: { name: input.name, contact: input.contact, note: input.note || null, needsPerson: true, lastMessageAt: new Date(), ...(!chat.preview && { preview: input.note.slice(0, 200) }) } }));
    if (!again) await this.notify(share, 'agents.visitorContact', { name: input.name, agent: share.agent.name });
    return { token };
  }

  /** The agent as the world sees it now. Everything that is off, private or suspended looks as if it never existed. */
  private async live(key: string): Promise<Live> {
    const share = /^[\w-]{16}$/.test(key) ? await this.db.system.agentShare.findUnique({ where: { key }, include: { agent: true } }) : null;
    if (!share?.isOn || share.agent.visibility !== 'WORKSPACE' || !(await this.switches.mayWork(share.organizationId, 'agents'))) throw new AppError(404, 'NOT_FOUND');
    return { ...share, organization: await this.db.system.organization.findUniqueOrThrow({ where: { id: share.organizationId } }), settings_: shareSettingsSchema.parse(share.settings) };
  }
  private async known(share: Live, token: string | null | undefined): Promise<VisitorChat | null> {
    return token ? this.db.tenant(share.organizationId, (tx) => tx.visitorChat.findFirst({ where: { tokenHash: sha256(token), shareId: share.id } })) : null;
  }
  /** The chat this browser already has, or a new one. */
  private async enter(share: Live, v: Visit): Promise<{ chat: VisitorChat; token: string }> {
    const known = await this.known(share, v.token);
    if (known) return { chat: known, token: v.token! };
    const token = randomToken(), own = new URL(this.env.APP_URL).hostname, source = v.source.toLowerCase();
    return { token, chat: await this.db.tenant(share.organizationId, (tx) => tx.visitorChat.create({ data: { organizationId: share.organizationId, shareId: share.id, tokenHash: sha256(token), source: source === own ? 'preview' : source } })) };
  }

  private async say(tx: Tx, chat: VisitorChat, fromVisitor: boolean, text: string, millicredits = 0n): Promise<VisitorMessage> {
    const row = await tx.visitorMessage.create({ data: { organizationId: chat.organizationId, chatId: chat.id, fromVisitor, text, millicredits } });
    await tx.visitorChat.update({ where: { id: chat.id }, data: { lastMessageAt: row.createdAt, ...(fromVisitor && { preview: text.replace(/\s+/g, ' ').slice(0, 200) }) } });
    return row;
  }

  private async compose(ctx: RequestContext, share: Live, chat: VisitorChat) {
    const orgId = share.organizationId;
    const { config, model, history } = await this.db.tenant(orgId, async (tx) => {
      const version = await tx.agentVersion.findUniqueOrThrow({ where: { agentId_number: { agentId: share.agentId, number: share.agent.version } } });
      const config: AgentConfig = agentConfigSchema.parse(version.config);
      const model: AiModel | null = await tx.aiModel.findFirst({ where: { id: config.modelId, isEnabled: true, removedAt: null } });
      return { config, model, history: (await tx.visitorMessage.findMany({ where: { chatId: chat.id }, orderBy: { createdAt: 'desc' }, take: HISTORY })).reverse() };
    });
    if (!model) throw new AppError(409, 'MODEL_UNAVAILABLE');
    const question = history.filter((m) => m.fromVisitor).slice(-2).map((m) => m.text).join('\n').slice(0, 2000);
    const found = config.knowledgeBaseIds.length ? await this.knowledge.retrieve(orgId, question, { knowledgeBaseIds: config.knowledgeBaseIds, userId: NOBODY, limit: 6 }) : { passages: [], calls: [] };
    const system = customerPrompt({
      agent: share.agent.name, business: share.organization.name, config, place: 'in the chat on its website', passages: found.passages,
      handover: share.settings_.askContact ? 'ask the customer to leave a name and phone number in the form below this chat, so that a colleague can get in touch' : 'tell the customer to contact the business directly',
      about: `Today is ${new Date().toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short', timeZone: ZONE })} in Sri Lanka.`,
    });
    const messages: ChatMessage[] = [{ role: 'system', content: [{ type: 'text', text: system }] }, ...history.map((m): ChatMessage => ({ role: m.fromVisitor ? 'user' : 'assistant', content: [{ type: 'text', text: m.text }] }))];
    const payer = share.createdById ?? (await this.db.system.organizationMember.findFirstOrThrow({ where: { organizationId: orgId, role: { key: 'OWNER' } } })).userId;
    return this.text.complete({ organizationId: orgId, userId: payer, module: 'visitor', requestId: ctx.requestId, model, messages, maxOutput: 800, temperature: config.temperature ?? undefined, endUser: chat.id, extra: found.calls });
  }

  private async today(tx: Tx, shareId: string): Promise<bigint> {
    return (await tx.visitorMessage.aggregate({ where: { chat: { shareId }, createdAt: { gte: startOfDay(ZONE) } }, _sum: { millicredits: true } }))._sum.millicredits ?? 0n;
  }

  /** Once in a while is enough: many visitors can meet the same trouble. */
  private async trouble(share: Live, type: string) {
    if (await this.redis.set(`visitor:trouble:${share.id}:${type}`, '1', 'EX', 6 * 3600, 'NX').catch(() => null)) await this.notify(share, type, { agent: share.agent.name });
  }
  private async notify(share: Live, type: string, params: Record<string, string>) {
    const members = await this.db.system.organizationMember.findMany({ where: { organizationId: share.organizationId, role: { permissions: { some: { permissionKey: 'agents.manage' } } } }, select: { userId: true }, take: 200 });
    if (members.length) await this.db.system.notification.createMany({ data: members.map(({ userId }) => ({ userId, type, params })) });
  }
}

const line = (m: VisitorMessage): VisitorLine => ({ id: m.id, fromVisitor: m.fromVisitor, text: m.text, at: m.createdAt.toISOString() });
