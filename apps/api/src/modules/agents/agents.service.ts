import { Injectable } from '@nestjs/common';
import { PlansService } from '../billing/plans.service.js';
import type { Agent, AgentVersion, Prisma, Tx } from '@omniai/database';
import {
  agentConfigSchema, MILLICREDITS, type AgentAvatar, type AgentConfig, type AgentDetail, type AgentItem, type AgentVersionItem, type MemoryItem, type RunItem, type ThreadItem, type Visibility,
} from '@omniai/shared';
import type { OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { runItem, usesTools } from './agent-runner.js';

interface AgentInput { name: string; description: string; avatar: AgentAvatar; visibility: Visibility; config: AgentConfig }
const visibleTo = (userId: string) => ({ OR: [{ visibility: 'WORKSPACE' as const }, { createdById: userId }] });
const MAX_AGENTS = 200;
/** Administrators read the activity list, so a private agent is not named there. */
const shownName = (a: { name: string; visibility: Visibility }) => (a.visibility === 'WORKSPACE' ? a.name : '•••');

/** A private agent exists only for its author. Runs and memories always belong to the person who made them. */
@Injectable()
export class AgentsService {
  constructor(private readonly db: Database, private readonly audit: AuditService, private readonly plans: PlansService) {}

  list(ctx: OrgContext): Promise<AgentItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const agents = await tx.agent.findMany({ where: { ownerId: null, ...visibleTo(ctx.user.id) }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], include: { share: true } });
      const names = await this.names(tx, agents);
      return agents.map((a) => this.item(ctx, a, names));
    });
  }

  detail(ctx: OrgContext, id: string): Promise<AgentDetail> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const agent = await this.agent(tx, ctx, id);
      const { config } = await tx.agentVersion.findUniqueOrThrow({ where: { agentId_number: { agentId: id, number: agent.version } } });
      const parsed = agentConfigSchema.parse(config);
      const model = await tx.aiModel.findFirst({ where: { id: parsed.modelId, isEnabled: true, removedAt: null } });
      return { ...this.item(ctx, agent, await this.names(tx, [agent])), config: parsed, modelProblem: !model ? 'MODEL_UNAVAILABLE' : !model.tools && usesTools(parsed) ? 'MODEL_NO_TOOLS' : null };
    });
  }

  create(ctx: OrgContext, { config, ...agent }: AgentInput): Promise<{ id: string }> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const count = await tx.agent.count({ where: { ownerId: null } });
      if (count >= MAX_AGENTS) throw new AppError(409, 'LIMIT_REACHED');
      await this.plans.assertRoom(tx, ctx, 'maxAgents', count);
      await this.validate(tx, ctx, config);
      const { id } = await tx.agent.create({ data: { ...agent, organizationId: ctx.org.id, createdById: ctx.user.id } });
      await this.addVersion(tx, ctx, id, 1, config);
      await this.audit.record(tx, ctx, 'agent.created', ctx.org.id, { name: shownName(agent) });
      return { id };
    });
  }

  /** Changed settings become a new version. Name, picture and sharing are not versioned. */
  async update(ctx: OrgContext, id: string, { config, ...input }: Partial<AgentInput>) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      await tx.$queryRaw`SELECT id FROM agents WHERE id = ${id}::uuid FOR UPDATE`;
      const agent = await this.manageable(tx, ctx, id);
      // Only the author may hide an agent, or it would vanish for the person who hid it.
      if (input.visibility === 'PRIVATE' && agent.visibility !== 'PRIVATE' && agent.createdById !== ctx.user.id) throw new AppError(403, 'FORBIDDEN');
      let { version } = agent;
      if (config) {
        const current = await tx.agentVersion.findUniqueOrThrow({ where: { agentId_number: { agentId: id, number: version } } });
        if (JSON.stringify(agentConfigSchema.parse(current.config)) !== JSON.stringify(config)) {
          await this.validate(tx, ctx, config, id);
          await this.addVersion(tx, ctx, id, ++version, config);
        }
      }
      await tx.agent.update({ where: { id }, data: { ...input, version } });
      await this.audit.record(tx, ctx, 'agent.updated', ctx.org.id, { name: shownName({ ...agent, ...input }), version: String(version) });
    });
  }

  async remove(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const agent = await this.manageable(tx, ctx, id);
      await tx.agent.delete({ where: { id } });
      await this.audit.record(tx, ctx, 'agent.removed', ctx.org.id, { name: shownName(agent) });
    });
  }

  versions(ctx: OrgContext, id: string): Promise<AgentVersionItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      await this.agent(tx, ctx, id);
      const rows = await tx.agentVersion.findMany({ where: { agentId: id }, orderBy: { number: 'desc' }, take: 50 });
      return rows.map((v: AgentVersion) => ({ number: v.number, createdBy: v.createdByName, createdAt: v.createdAt.toISOString(), config: agentConfigSchema.parse(v.config) }));
    });
  }

  async restore(ctx: OrgContext, id: string, number: number) {
    const config = await this.db.tenant(ctx.org.id, async (tx) => {
      await this.manageable(tx, ctx, id);
      const version = await tx.agentVersion.findUnique({ where: { agentId_number: { agentId: id, number } } });
      if (!version) throw new AppError(404, 'NOT_FOUND');
      return agentConfigSchema.parse(version.config);
    });
    await this.update(ctx, id, { config });
  }

  /** Conversations with this agent, newest first. */
  threads(ctx: OrgContext, id: string): Promise<ThreadItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      await this.agent(tx, ctx, id, true);
      const rows = await tx.$queryRaw<{ id: string; title: string; runs: number; millicredits: bigint; last: Date; status: ThreadItem['status'] }[]>`
        SELECT thread_id AS id, (array_agg(input ORDER BY created_at))[1] AS title, count(*)::int AS runs, sum(millicredits)::bigint AS millicredits, max(created_at) AS last,
          (array_agg(status ORDER BY created_at DESC))[1]::text AS status
        FROM agent_executions WHERE agent_id = ${id}::uuid AND user_id = ${ctx.user.id}::uuid AND parent_id IS NULL AND routine_id IS NULL
        GROUP BY thread_id ORDER BY last DESC LIMIT 100`;
      return rows.map((r) => ({ id: r.id, title: r.title.replace(/\s+/g, ' ').slice(0, 120), runs: r.runs, credits: Number(r.millicredits) / MILLICREDITS, lastRunAt: r.last.toISOString(), status: r.status }));
    });
  }

  executions(ctx: OrgContext, id: string, threadId?: string): Promise<RunItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      await this.agent(tx, ctx, id, true);
      const rows = await tx.agentExecution.findMany({
        where: { agentId: id, userId: ctx.user.id, parentId: null, ...(threadId && { threadId }) }, orderBy: { createdAt: 'desc' }, take: 50, include: { steps: { orderBy: { position: 'asc' } } },
      });
      return rows.reverse().map(runItem);
    });
  }

  memories(ctx: OrgContext, id: string): Promise<MemoryItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const rows = await tx.agentMemory.findMany({ where: { agentId: id, userId: ctx.user.id }, orderBy: { createdAt: 'desc' } });
      return rows.map((m) => ({ id: m.id, content: m.content, createdAt: m.createdAt.toISOString() }));
    });
  }

  async forget(ctx: OrgContext, id: string, memoryId: string) {
    await this.db.tenant(ctx.org.id, (tx) => tx.agentMemory.deleteMany({ where: { id: memoryId, agentId: id, userId: ctx.user.id } }));
  }

  /** A personal assistant only counts where conversations are read, and only for its owner. */
  private async agent(tx: Tx, ctx: OrgContext, id: string, orAssistant = false) {
    const agent = await tx.agent.findFirst({ where: { id, ...(orAssistant ? { AND: [{ OR: [{ ownerId: null }, { ownerId: ctx.user.id }] }] } : { ownerId: null }), ...visibleTo(ctx.user.id) }, include: { share: true } });
    if (!agent) throw new AppError(404, 'NOT_FOUND');
    return agent;
  }

  private canManage = (ctx: OrgContext, a: Agent) => a.createdById === ctx.user.id || ctx.org.permissions.includes('agents.manage');

  private async manageable(tx: Tx, ctx: OrgContext, id: string) {
    const agent = await this.agent(tx, ctx, id);
    if (!this.canManage(ctx, agent)) throw new AppError(403, 'FORBIDDEN');
    return agent;
  }

  private async validate(tx: Tx, ctx: OrgContext, c: AgentConfig, selfId?: string) {
    const model = await tx.aiModel.findFirst({ where: { id: c.modelId, isEnabled: true, removedAt: null } });
    if (!model) throw new AppError(409, 'MODEL_UNAVAILABLE');
    if (!model.tools && usesTools(c)) throw new AppError(409, 'MODEL_NO_TOOLS');
    const [bases, delegates] = await Promise.all([
      tx.knowledgeBase.count({ where: { id: { in: c.knowledgeBaseIds }, OR: [{ ownerId: null }, { ownerId: ctx.user.id }] } }), tx.agent.count({ where: { id: { in: c.delegateIds, ...(selfId && { not: selfId }) }, ownerId: null, ...visibleTo(ctx.user.id) } }),
    ]);
    const invalid = [...(bases !== new Set(c.knowledgeBaseIds).size ? ['knowledgeBaseIds'] : []), ...(delegates !== new Set(c.delegateIds).size ? ['delegateIds'] : [])];
    if (invalid.length) throw new AppError(400, 'VALIDATION_FAILED', invalid.map((f) => ({ field: `config.${f}`, message: 'invalid' })));
  }

  private addVersion(tx: Tx, ctx: OrgContext, agentId: string, number: number, config: AgentConfig) {
    return tx.agentVersion.create({ data: { organizationId: ctx.org.id, agentId, number, config: config as unknown as Prisma.InputJsonValue, createdByName: ctx.user.name }, select: { id: true } });
  }

  private async names(tx: Tx, agents: Agent[]) {
    const users = await tx.user.findMany({ where: { id: { in: agents.flatMap((a) => a.createdById ?? []) } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  private item(ctx: OrgContext, a: Agent & { share?: { isOn: boolean } | null }, names: Map<string, string>): AgentItem {
    return {
      id: a.id, name: a.name, description: a.description, avatar: a.avatar as AgentAvatar, visibility: a.visibility, version: a.version, mine: a.createdById === ctx.user.id, canManage: this.canManage(ctx, a),
      creator: (a.createdById && names.get(a.createdById)) || null, shared: a.visibility === 'WORKSPACE' && !!a.share?.isOn, updatedAt: a.updatedAt.toISOString(),
    };
  }
}
