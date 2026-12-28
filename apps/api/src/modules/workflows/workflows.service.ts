import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, Workflow, WorkflowRun, WorkflowStep } from '@omniai/database';
import {
  checkWorkflow, isTrigger, MAX_WORKFLOWS, MILLICREDITS, nextTime, NODE_CONFIG, STEP_CONNECTION, STEP_GOOGLE, type NodeConfig, type NodeType, type Page, type PublicForm, type TriggerType, type WorkflowDefinition, type WorkflowDetail, type WorkflowField, type WorkflowIssue, type WorkflowItem,
  type WorkflowRunDetail, type WorkflowRunItem,
} from '@omniai/shared';
import { randomToken, Storage, type Env } from '@omniai/shared/server';
import type { OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV } from '../../common/infra.module.js';
import { PlansService } from '../billing/plans.service.js';
import { AuditService } from '../audit/audit.service.js';
import { WorkflowEngine } from './engine.js';
import { WorkflowStarter } from './starter.js';

const withLast = { runs: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, createdAt: true } } } as const satisfies Prisma.WorkflowInclude;
type Listed = Workflow & { runs: { status: WorkflowRun['status']; createdAt: Date }[] };
const definitionOf = (v: unknown) => v as WorkflowDefinition;
const asJson = (v: unknown) => v as Prisma.InputJsonValue;
const triggerOf = (d: WorkflowDefinition) => d.nodes.find((n) => isTrigger(n.type));

@Injectable()
export class WorkflowsService {
  private readonly storage: Storage | null;
  constructor(private readonly db: Database, private readonly starter: WorkflowStarter, private readonly engine: WorkflowEngine, private readonly audit: AuditService, private readonly plans: PlansService, @Inject(ENV) env: Env) { this.storage = Storage.from(env); }

  // --- Building ---

  async list(ctx: OrgContext): Promise<WorkflowItem[]> {
    const rows = await this.db.tenant(ctx.org.id, (tx) => tx.workflow.findMany({ include: withLast, orderBy: { updatedAt: 'desc' }, take: MAX_WORKFLOWS }));
    return rows.map((w) => item(ctx, w));
  }
  async get(ctx: OrgContext, id: string): Promise<WorkflowDetail> {
    const { w, version } = await this.db.tenant(ctx.org.id, async (tx) => {
      const w = await tx.workflow.findUnique({ where: { id }, include: withLast });
      return { w, version: w?.version ? await tx.workflowVersion.findUnique({ where: { workflowId_number: { workflowId: id, number: w.version } } }) : null };
    });
    if (!w) throw new AppError(404, 'NOT_FOUND');
    return { ...item(ctx, w), definition: definitionOf(w.draft), revision: w.revision, publicToken: ctx.org.permissions.includes('workflows.manage') ? w.publicToken : '', published: version ? definitionOf(version.definition) : null };
  }
  async create(ctx: OrgContext, input: { name: string; description: string; definition: WorkflowDefinition }) {
    return this.db.tenant(ctx.org.id, async (tx) => {
      if ((await tx.workflow.count()) >= MAX_WORKFLOWS) throw new AppError(409, 'LIMIT_REACHED');
      const w = await tx.workflow.create({ data: { organizationId: ctx.org.id, createdById: ctx.user.id, name: input.name, description: input.description, draft: asJson(input.definition), publicToken: randomToken() }, select: { id: true } });
      await this.audit.record(tx, ctx, 'workflow.created', ctx.org.id, { name: input.name });
      return w;
    });
  }
  /** Two people editing at once: the second one is told instead of quietly overwriting the first. */
  async update(ctx: OrgContext, id: string, { definition, revision, ...input }: { name?: string; description?: string; definition?: WorkflowDefinition; revision?: number }) {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const { count } = await tx.workflow.updateMany({ where: { id, ...(definition && { revision }) }, data: { ...input, ...(definition && { draft: asJson(definition), revision: { increment: 1 } }) } });
      if (!count) throw (await tx.workflow.count({ where: { id } })) ? new AppError(409, 'WF_CHANGED') : new AppError(404, 'NOT_FOUND');
      return { revision: (await tx.workflow.findUniqueOrThrow({ where: { id }, select: { revision: true } })).revision };
    });
  }
  async remove(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const w = await this.find(tx, id);
      await tx.workflow.delete({ where: { id } });
      await this.audit.record(tx, ctx, 'workflow.removed', ctx.org.id, { name: w.name });
    });
  }
  private async find(tx: Prisma.TransactionClient, id: string) { const w = await tx.workflow.findUnique({ where: { id } }); if (!w) throw new AppError(404, 'NOT_FOUND'); return w; }

  /** What a checked workflow runs with: every setting present, with its default where nothing was chosen. */
  private complete(d: WorkflowDefinition): WorkflowDefinition { return { ...d, nodes: d.nodes.map((n) => ({ ...n, config: NODE_CONFIG[n.type].parse(n.config) as Record<string, unknown> })) }; }

  /** Everything that would make it fail, found before anybody relies on it. */
  private async check(tx: Prisma.TransactionClient, d: WorkflowDefinition): Promise<WorkflowIssue[]> {
    const issues = checkWorkflow(d);
    const [connections, agents, models, numbers, templates] = [
      await tx.integrationConnection.findMany({ select: { id: true, kind: true, services: true } }), new Set((await tx.agent.findMany({ where: { visibility: 'WORKSPACE' }, select: { id: true } })).map((a) => a.id)),
      new Set((await tx.aiModel.findMany({ where: { isEnabled: true, removedAt: null }, select: { id: true } })).map((m) => m.id)), await tx.whatsappPhoneNumber.findMany({ where: { connection: { status: { not: 'DISCONNECTED' } } }, select: { id: true, connectionId: true } }),
      await tx.whatsappTemplate.findMany({ select: { id: true, connectionId: true } }),
    ];
    for (const n of d.nodes) {
      const c = n.config as Record<string, string>, wrong = (field: string) => { if (!issues.some((i) => i.nodeId === n.id && i.field === field)) issues.push({ nodeId: n.id, code: 'gone', field }); };
      const needs = STEP_CONNECTION[n.type], used = c.connectionId ? connections.find((x) => x.id === c.connectionId) : undefined, service = STEP_GOOGLE[n.type];
      if (needs && c.connectionId && (!used || !needs.kinds.includes(used.kind))) wrong('connectionId');
      if (used?.kind === 'GOOGLE' && service && !used.services.includes(service)) issues.push({ nodeId: n.id, code: 'googleService', field: 'connectionId', detail: service });
      if (n.type === 'ai_agent' && c.agentId && !agents.has(c.agentId)) wrong('agentId');
      if (n.type === 'ai_text' && c.modelId && !models.has(c.modelId)) wrong('modelId');
      if ((n.type === 'whatsapp_send' || n.type === 'whatsapp_in') && c.numberId && !numbers.some((x) => x.id === c.numberId)) wrong('numberId');
      if (n.type === 'whatsapp_send' && c.mode === 'template' && c.templateId && !templates.some((t) => t.id === c.templateId && t.connectionId === numbers.find((x) => x.id === c.numberId)?.connectionId)) wrong('templateId');
    }
    return issues;
  }

  async publish(ctx: OrgContext, id: string): Promise<{ version: number }> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const w = await this.find(tx, id), draft = definitionOf(w.draft), issues = await this.check(tx, draft);
      if (issues.length) throw new AppError(409, 'WF_NOT_READY', issues);
      if (!w.isActive) await this.plans.assertRoom(tx, ctx, 'maxWorkflows', await tx.workflow.count({ where: { isActive: true } }));
      const definition = this.complete(draft), trigger = triggerOf(definition)!, version = w.version + 1;
      await tx.workflowVersion.create({ data: { organizationId: ctx.org.id, workflowId: id, number: version, definition: asJson(definition), publishedById: ctx.user.id } });
      await tx.workflow.update({ where: { id }, data: { version, publishedRevision: w.revision, isActive: true, trigger: trigger.type, nextRunAt: trigger.type === 'schedule' ? nextTime(trigger.config as NodeConfig<'schedule'>, new Date()) : null } });
      await this.audit.record(tx, ctx, 'workflow.published', ctx.org.id, { name: w.name, version: String(version) });
      return { version };
    });
  }
  async setActive(ctx: OrgContext, id: string, active: boolean) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const w = await this.find(tx, id);
      if (!w.version) throw new AppError(409, 'WF_INACTIVE');
      if (w.isActive === active) return;
      if (active) await this.plans.assertRoom(tx, ctx, 'maxWorkflows', await tx.workflow.count({ where: { isActive: true } }));
      const d = definitionOf((await tx.workflowVersion.findUniqueOrThrow({ where: { workflowId_number: { workflowId: id, number: w.version } } })).definition), trigger = triggerOf(d)!;
      await tx.workflow.update({ where: { id }, data: { isActive: active, nextRunAt: active && trigger.type === 'schedule' ? nextTime(trigger.config as NodeConfig<'schedule'>, new Date()) : null } });
      await this.audit.record(tx, ctx, active ? 'workflow.activated' : 'workflow.deactivated', ctx.org.id, { name: w.name });
    });
  }
  /** The old address of the form or webhook stops working at once. */
  async newAddress(ctx: OrgContext, id: string) {
    const publicToken = randomToken();
    await this.db.tenant(ctx.org.id, async (tx) => { await this.find(tx, id); await tx.workflow.update({ where: { id }, data: { publicToken } }); });
    return { publicToken };
  }

  // --- Running ---

  async execute(ctx: OrgContext, id: string, { input, draft }: { input: Record<string, unknown>; draft: boolean }): Promise<{ id: string }> {
    if (draft && !ctx.org.permissions.includes('workflows.manage')) throw new AppError(403, 'FORBIDDEN');
    const { w, definition } = await this.db.tenant(ctx.org.id, async (tx) => {
      const w = await this.find(tx, id);
      if (draft) {
        const issues = await this.check(tx, definitionOf(w.draft));
        if (issues.length) throw new AppError(409, 'WF_NOT_READY', issues);
        return { w, definition: this.complete(definitionOf(w.draft)) };
      }
      if (!w.isActive) throw new AppError(409, 'WF_INACTIVE');
      return { w, definition: definitionOf((await tx.workflowVersion.findUniqueOrThrow({ where: { workflowId_number: { workflowId: id, number: w.version } } })).definition) };
    });
    const trigger = triggerOf(definition)!, fields = (trigger.config.fields ?? null) as WorkflowField[] | null;
    // By hand, other triggers get what the person typed in as an example.
    const run = await this.starter.start(w, { trigger: trigger.type as TriggerType, input: fields ? answers(fields, input) : input, userId: ctx.user.id, ...(draft && { draft: definition }) });
    return { id: run! };
  }

  async runs(ctx: OrgContext, f: { workflowId?: string; status?: WorkflowRun['status']; cursor?: string; limit: number }): Promise<Page<WorkflowRunItem>> {
    const rows = await this.db.tenant(ctx.org.id, (tx) => tx.workflowRun.findMany({
      where: { workflowId: f.workflowId, status: f.status }, include: { workflow: { select: { name: true } }, steps: { where: { status: 'WAITING' }, select: { type: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: f.limit + 1, ...(f.cursor && { cursor: { id: f.cursor }, skip: 1 }),
    }));
    return { items: rows.slice(0, f.limit).map((r) => runItem(r, r.workflow.name, r.steps)), nextCursor: rows.length > f.limit ? rows[f.limit - 1]!.id : null };
  }
  async run(ctx: OrgContext, id: string): Promise<WorkflowRunDetail> {
    const found = await this.db.tenant(ctx.org.id, async (tx) => {
      const r = await tx.workflowRun.findUnique({ where: { id }, include: { workflow: { select: { name: true } }, steps: { orderBy: [{ startedAt: 'asc' }, { id: 'asc' }] } } });
      return r && { r, definition: definitionOf(r.definition ?? (await tx.workflowVersion.findUniqueOrThrow({ where: { workflowId_number: { workflowId: r.workflowId, number: r.version! } } })).definition) };
    });
    if (!found) throw new AppError(404, 'NOT_FOUND');
    const { r, definition } = found, deciders = [...new Set(r.steps.map((s) => s.decidedById).filter((x): x is string => !!x))];
    const names = new Map((deciders.length ? await this.db.system.user.findMany({ where: { id: { in: deciders } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name]));
    return {
      ...runItem(r, r.workflow.name, r.steps), input: r.input, definition, canRetry: r.status === 'FAILED' && r.steps.some((s) => s.status === 'FAILED' && !s.handle),
      steps: r.steps.map((s) => ({
        id: s.id, nodeId: s.nodeId, iteration: s.iteration, type: s.type as NodeType, name: definition.nodes.find((n) => n.id === s.nodeId)?.name ?? '', status: s.status, handle: s.handle, input: s.input, output: s.output, errorCode: s.errorCode, errorText: s.errorText, attempts: s.attempts,
        credits: Number(s.millicredits) / MILLICREDITS, fileUrl: s.fileKey ? `/api/v1/workflow-files/${s.id}` : null, decidedBy: (s.decidedById && names.get(s.decidedById)) || null, wakeAt: s.wakeAt?.toISOString() ?? null, startedAt: s.startedAt.toISOString(), durationMs: s.finishedAt ? s.finishedAt.getTime() - s.startedAt.getTime() : null,
      })),
    };
  }
  stop(ctx: OrgContext, id: string) { return this.engine.stop(ctx.org.id, id); }
  retry(ctx: OrgContext, id: string) { return this.engine.retry(ctx.org.id, id); }
  decide(ctx: OrgContext, id: string, stepId: string, approve: boolean) { return this.engine.decide(ctx.org.id, id, stepId, approve, ctx.user.id); }

  // --- From outside ---

  /** Unknown, switched off and of another kind all look the same. */
  private async open(token: string, trigger: 'form' | 'webhook') {
    const w = /^[\w-]{43}$/.test(token) ? await this.db.system.workflow.findFirst({ where: { publicToken: token, isActive: true, trigger }, include: { versions: { orderBy: { number: 'desc' }, take: 1 } } }) : null;
    if (!w) throw new AppError(404, 'NOT_FOUND');
    return { w, config: triggerOf(definitionOf(w.versions[0]!.definition))!.config };
  }
  async form(token: string): Promise<PublicForm> { return (await this.open(token, 'form')).config as NodeConfig<'form'>; }
  async submit(token: string, input: { values: Record<string, string>; website: string }) {
    const { w, config } = await this.open(token, 'form');
    // Machines fill in everything they find. They get the same answer as people.
    if (!input.website) await this.starter.start(w, { trigger: 'form', input: answers((config as NodeConfig<'form'>).fields, input.values) });
  }
  async webhook(token: string, data: { body: unknown; query: unknown }) {
    const { w } = await this.open(token, 'webhook');
    return { accepted: true, run: await this.starter.start(w, { trigger: 'webhook', input: data }) };
  }
  /** The id of the step is the secret in this link, so documents can be sent to customers. */
  async file(stepId: string): Promise<string> {
    const s = await this.db.system.workflowStep.findUnique({ where: { id: stepId } });
    if (!s?.fileKey || !this.storage) throw new AppError(404, 'NOT_FOUND');
    return this.storage.link(s.fileKey, 'application/octet-stream', String((s.output as { name?: string } | null)?.name ?? 'document.docx'));
  }
}

function answers(fields: WorkflowField[], given: Record<string, unknown>): Record<string, string | number> {
  const wrong: { field: string; message: string }[] = [], out: Record<string, string | number> = {};
  for (const f of fields) {
    const raw = Object.hasOwn(given, f.key) ? given[f.key] : '', v = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim().slice(0, f.type === 'long' ? 5000 : 500) : '';
    const bad = !v ? (f.required ? 'required' : null)
      : f.type === 'email' && !/^\S+@\S+\.\S+$/.test(v) ? 'email' : f.type === 'phone' && v.replace(/\D/g, '').length < 7 ? 'phone' : f.type === 'number' && !Number.isFinite(Number(v)) ? 'invalid' : f.type === 'choice' && !f.options.includes(v) ? 'invalid' : null;
    if (bad) wrong.push({ field: f.key, message: bad });
    out[f.key] = f.type === 'number' && v ? Number(v) : v;
  }
  if (wrong.length) throw new AppError(400, 'VALIDATION_FAILED', wrong);
  return out;
}

const item = (ctx: OrgContext, w: Listed): WorkflowItem => ({
  id: w.id, name: w.name, description: w.description, trigger: (w.trigger ?? triggerOf(definitionOf(w.draft))?.type ?? null) as TriggerType | null, version: w.version, isActive: w.isActive, changed: w.publishedRevision !== w.revision, nextRunAt: w.nextRunAt?.toISOString() ?? null,
  lastRun: w.runs[0] ? { status: w.runs[0].status, at: w.runs[0].createdAt.toISOString() } : null, updatedAt: w.updatedAt.toISOString(), canManage: ctx.org.permissions.includes('workflows.manage'),
});
const runItem = (r: WorkflowRun, workflowName: string, steps: (Pick<WorkflowStep, 'type'> & Partial<Pick<WorkflowStep, 'status'>>)[]): WorkflowRunItem => {
  const waiting = r.status === 'WAITING' || r.status === 'RUNNING' ? steps.filter((s) => (s.status ?? 'WAITING') === 'WAITING') : [];
  return {
    id: r.id, workflowId: r.workflowId, workflowName, version: r.version, trigger: r.trigger as TriggerType, status: r.status, errorCode: r.errorCode, errorText: r.errorText, credits: Number(r.millicredits) / MILLICREDITS,
    waitingFor: waiting.some((s) => s.type === 'approval') ? 'approval' : waiting.length ? 'time' : null, createdAt: r.createdAt.toISOString(), durationMs: r.finishedAt ? r.finishedAt.getTime() - r.createdAt.getTime() : null,
  };
};
