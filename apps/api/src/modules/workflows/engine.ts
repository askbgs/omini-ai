import { Inject, Injectable, type BeforeApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { AiError } from '@omniai/ai';
import { InsufficientCreditsError, Prisma, type Tx, type Workflow, type WorkflowRun, type WorkflowStep } from '@omniai/database';
import { handleAfterError, isTrigger, lookUp, loopBody, loopResults, nextTime, plan, type DoneStep, type ErrorCode, type NodeConfig, type WorkflowDefinition, type WorkflowNode } from '@omniai/shared';
import { QUEUES, type WorkflowJob } from '@omniai/shared/server';
import { Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { AppError } from '../../common/errors.js';
import { Database, LOGGER, REDIS } from '../../common/infra.module.js';
import { Switchboard } from '../platform/switchboard.js';
import { AiService } from '../ai/ai.service.js';
import { IntegrationError } from '../integrations/clients.js';
import { WorkflowStarter } from './starter.js';
import { filled, repeatable, StepsService, type StepResult } from './steps.js';

const LEASE_MS = 90_000;
const MINUTE = 60_000;
const STEP_LIMIT_MS = 11 * MINUTE; // agents may take ten
const MAX_STEPS = 2000;
const MAX_OUTPUT = 300_000;
const MAX_SHOWN = 60_000;
const KEEP_DAYS = 30;
type Problem = { code: ErrorCode; text: string; temporary: boolean };

/**
 * Carries runs forward, one step at a time. Everything a run knows is in the database, and what comes next is worked out from its
 * finished steps, so any process can go on where another one stopped. A step that could be felt outside is written down before it
 * starts and never repeated by itself.
 */
@Injectable()
export class WorkflowEngine implements OnModuleInit, BeforeApplicationShutdown {
  private worker?: Worker<WorkflowJob>;
  private workerRedis?: Redis;
  private stopping = false;

  constructor(private readonly db: Database, private readonly steps: StepsService, private readonly starter: WorkflowStarter, private readonly ai: AiService, private readonly switches: Switchboard, @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger) {}

  onModuleInit() {
    this.workerRedis = this.redis.duplicate({ maxRetriesPerRequest: null }).on('error', () => undefined);
    this.worker = new Worker(QUEUES.workflows, async (job) => { if ('runId' in job.data) await this.advance(job.data.organizationId as string, job.data.runId as string); else await this.sweep(); }, { connection: this.workerRedis, concurrency: 10, lockDuration: 60_000 });
    this.worker.on('failed', (job, error) => this.logger.warn({ job: job?.name, attempt: job?.attemptsMade, err: error.message }, 'workflow job failed'));
    this.worker.on('error', () => undefined); // the main connection already logs outages
    void this.starter.queue.upsertJobScheduler('sweep', { every: MINUTE }, { name: 'sweep', data: {} }).catch((e: Error) => this.logger.error({ err: e.message }, 'could not schedule the workflow sweep'));
  }
  /** Finishes the step in hand. The rest of the run goes on in the next process. */
  async beforeApplicationShutdown() {
    this.stopping = true;
    await Promise.race([this.worker?.close().catch(() => undefined), new Promise((r) => setTimeout(r, 20_000).unref())]);
    this.workerRedis?.disconnect();
  }

  // --- One run ---

  async advance(orgId: string, runId: string) {
    // A run of a suspended workspace stays where it is. The sweep comes back to it.
    if (!(await this.switches.mayWork(orgId, 'workflows'))) return;
    const lease = () => new Date(Date.now() + LEASE_MS);
    const { count } = await this.db.system.workflowRun.updateMany({ where: { id: runId, organizationId: orgId, status: 'RUNNING', OR: [{ busyUntil: null }, { busyUntil: { lt: new Date() } }] }, data: { busyUntil: lease() } });
    if (!count) return;
    const abort = new AbortController();
    // Keeps the lease as long as there is one, and notices when a person stops the run in the middle of a long step.
    const heart = setInterval(() => void this.db.system.workflowRun.updateManyAndReturn({ where: { id: runId, busyUntil: { not: null } }, data: { busyUntil: lease() }, select: { status: true } }).then(([r]) => { if (r?.status !== 'RUNNING') abort.abort(new Error('stopped')); }, () => undefined), 5000);
    try {
      while (!(await this.next(orgId, runId, abort.signal))) if (this.stopping) { await this.release(runId); await this.starter.wake(orgId, runId); return; }
    } catch (error) {
      this.logger.error({ runId, err: (error as Error).message }, 'workflow run broke off');
      await this.release(runId);
      throw error;
    } finally { clearInterval(heart); }
  }
  private release(runId: string) { return this.db.system.workflowRun.updateMany({ where: { id: runId }, data: { busyUntil: null } }); }

  /** Does one thing. Returns true when there is nothing more to do now. */
  private async next(orgId: string, runId: string, signal: AbortSignal): Promise<boolean> {
    const picked = await this.db.tenant(orgId, async (tx) => {
      const run = await this.lock(tx, runId);
      if (!run || run.status !== 'RUNNING') { await tx.workflowRun.updateMany({ where: { id: runId }, data: { busyUntil: null } }); return null; }
      const workflow = await tx.workflow.findUniqueOrThrow({ where: { id: run.workflowId } });
      const definition = (run.definition ?? (await tx.workflowVersion.findUniqueOrThrow({ where: { workflowId_number: { workflowId: run.workflowId, number: run.version! } } })).definition) as unknown as WorkflowDefinition;
      const rows = await tx.workflowStep.findMany({ where: { runId }, orderBy: [{ startedAt: 'asc' }, { id: 'asc' }] });
      const node = (id: string) => definition.nodes.find((n) => n.id === id)!;
      const end = async (status: 'COMPLETE' | 'FAILED', code?: ErrorCode, text?: string) => { await tx.workflowRun.update({ where: { id: runId }, data: { status, errorCode: code ?? null, errorText: text ?? null, finishedAt: new Date(), busyUntil: null, wakeAt: null } }); return { ended: status, run, workflow }; };

      // Left over from a process that died in the middle of a step.
      const cut = rows.find((s) => s.status === 'RUNNING');
      if (cut && !repeatable(node(cut.nodeId))) {
        await tx.workflowStep.update({ where: { id: cut.id }, data: { status: 'FAILED', errorCode: 'WF_INTERRUPTED', finishedAt: new Date() } });
        return end('FAILED', 'WF_INTERRUPTED', node(cut.nodeId).name);
      }
      if (cut) return { run, workflow, definition, rows, node: node(cut.nodeId), step: await tx.workflowStep.update({ where: { id: cut.id }, data: { startedAt: new Date() } }) };

      const p = plan(definition, rows as DoneStep[]);
      for (const id of p.finished) {
        const s = rows.find((x) => x.nodeId === id)!, count = (s.output as { count: number }).count;
        await tx.workflowStep.update({ where: { id: s.id }, data: { status: 'COMPLETE', handle: 'done', output: clean({ count, results: loopResults(definition, id, rows as DoneStep[], count) }), finishedAt: new Date() } });
      }
      if (p.finished.length) return 'again' as const;
      if (p.done) return end('COMPLETE');
      if (rows.length >= MAX_STEPS) return end('FAILED', 'WF_TOO_LONG');
      const [first] = p.ready;
      if (!first) {
        const waiting = rows.filter((s) => s.status === 'WAITING').map((s) => s.wakeAt!.getTime());
        if (!waiting.length) return end('FAILED', 'INTERNAL'); // cannot happen in a checked workflow
        await tx.workflowRun.update({ where: { id: runId }, data: { status: 'WAITING', busyUntil: null, wakeAt: new Date(Math.min(...waiting)) } });
        return null;
      }
      const n = node(first.nodeId);
      return { run, workflow, definition, rows, node: n, step: await tx.workflowStep.create({ data: { organizationId: orgId, runId, nodeId: n.id, iteration: first.iteration, type: n.type } }) };
    });
    if (picked === null) return true;
    if (picked === 'again') return false;
    if ('ended' in picked) { if (picked.ended === 'FAILED') await this.tell(picked.workflow, picked.run); return true; }
    await this.perform(picked, signal);
    return false;
  }

  private async lock(tx: Tx, runId: string): Promise<WorkflowRun | null> {
    await tx.$queryRaw`SELECT 1 FROM workflow_runs WHERE id = ${runId}::uuid FOR UPDATE`;
    return tx.workflowRun.findUnique({ where: { id: runId } });
  }

  private async perform({ run, workflow, definition, rows, node, step }: { run: WorkflowRun; workflow: Workflow; definition: WorkflowDefinition; rows: WorkflowStep[]; node: WorkflowNode; step: WorkflowStep }, outer: AbortSignal) {
    const data = this.data(definition, run, rows, node.id, step.iteration);
    const signal = AbortSignal.any([outer, AbortSignal.timeout(STEP_LIMIT_MS)]);
    let result: StepResult | null = null, problem: Problem | null = null, shown: Record<string, unknown> = {}, attempts = 1, spent = 0n;
    for (; ; attempts++) {
      try {
        shown = filled(node.type, node.config, data);
        const done = await this.steps.run({ workflow, run, definition, node, stepId: step.id, data, payer: await this.payer(run, workflow), signal }, shown);
        if (JSON.stringify(done.output).length > MAX_OUTPUT) throw new AppError(413, 'WF_TOO_LARGE');
        result = done; problem = null;
        spent += done.millicredits ?? 0n;
      } catch (error) {
        spent += (error as { millicredits?: bigint }).millicredits ?? 0n;
        problem = explain(error);
        this.logger[problem.code === 'INTERNAL' ? 'error' : 'warn']({ runId: run.id, node: node.type, attempt: attempts, code: problem.code, err: (error as Error).message.slice(0, 300) }, 'workflow step failed');
      }
      // Again only if the other side said "later", or if doing it twice cannot be felt anywhere.
      // "Later" is worth two more tries even if the author did not ask for them.
      if (!problem || outer.aborted || !(problem.temporary || repeatable(node)) || attempts > Math.max(node.retries, problem.temporary ? 2 : 0)) break;
      await new Promise((r) => setTimeout(r, WorkflowEngine.pauseMs * 2 ** (attempts - 1)));
    }
    if (problem) problem.code = this.ai.shownCode(problem.code, 'USER');
    const carryOn = !!problem && node.onError === 'continue' && !outer.aborted;
    const waiting = !!result?.wakeAt, ended = !waiting && !result?.looping;
    await this.db.tenant(run.organizationId, async (tx) => {
      const now = await this.lock(tx, run.id);
      await tx.workflowStep.update({
        where: { id: step.id },
        data: {
          input: clean(cut(shown)), attempts, millicredits: { increment: spent }, fileKey: result?.fileKey, ...(ended && { finishedAt: new Date() }),
          ...(problem ? { status: 'FAILED', errorCode: problem.code, errorText: problem.text.slice(0, 1000), handle: carryOn ? handleAfterError(node.type) : null, output: { error: problem.text || problem.code } }
            : { status: waiting ? 'WAITING' : result!.looping ? 'LOOPING' : 'COMPLETE', output: clean(result!.output), handle: ended ? (result!.handle ?? 'out') : null, wakeAt: result!.wakeAt ?? null }),
        },
      });
      await tx.workflowRun.update({ where: { id: run.id }, data: { millicredits: { increment: spent }, ...(problem && !carryOn && now?.status === 'RUNNING' && { status: 'FAILED', errorCode: problem.code, errorText: problem.text.slice(0, 1000), finishedAt: new Date(), busyUntil: null }) } });
    });
    if (problem && !carryOn && !outer.aborted) await this.tell(workflow, run);
  }
  static pauseMs = 2000;

  /** What the blanks of a step can refer to. In a loop, results of the same round come before those from outside. */
  private data(d: WorkflowDefinition, run: WorkflowRun, rows: WorkflowStep[], nodeId: string, iteration: number): Record<string, unknown> {
    const s = d.nodes.find((n) => n.type === 'schedule'), timeZone = (s?.config as { timezone?: string } | undefined)?.timezone ?? 'Asia/Colombo', now = new Date();
    const data: Record<string, unknown> = { trigger: run.input, today: now.toLocaleDateString('en-CA', { timeZone }), now: `${now.toLocaleDateString('en-CA', { timeZone })} ${now.toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' })}` };
    for (const r of rows) if ((r.iteration === -1 || r.iteration === iteration) && r.status !== 'WAITING' && r.status !== 'RUNNING') data[r.nodeId] = r.output;
    const loop = iteration >= 0 ? d.nodes.find((n) => n.type === 'loop' && loopBody(d, n.id).has(nodeId)) : undefined;
    if (loop) { data.item = lookUp(data[loop.id], `items.${iteration}`); data.item_number = iteration + 1; }
    return data;
  }

  /** Whose name stands on the bill: who started it, who built it, or the owner. Always someone who is still here. */
  private async payer(run: WorkflowRun, workflow: Workflow) {
    const member = async (userId: string | null) => (userId ? this.db.system.organizationMember.findFirst({ where: { organizationId: run.organizationId, userId, user: { suspendedAt: null } }, include: { user: true } }) : null);
    const found = (await member(run.startedById)) ?? (await member(workflow.createdById)) ?? (await this.db.system.organizationMember.findFirstOrThrow({ where: { organizationId: run.organizationId, role: { key: 'OWNER' } }, include: { user: true } }));
    return found.user;
  }

  /** Whoever pressed the button sees it on the screen. For all others, one message an hour is enough. */
  private async tell(workflow: Workflow, run: WorkflowRun) {
    if (run.startedById) return;
    if (await this.redis.set(`wf:failed:${workflow.id}`, '1', 'EX', 3600, 'NX').catch(() => null)) await this.starter.notify(workflow.organizationId, 'workflow.failed', { name: workflow.name, workflow: workflow.id, run: run.id });
  }

  // --- People ---

  async decide(orgId: string, runId: string, stepId: string, approve: boolean, userId: string | null) {
    await this.db.tenant(orgId, async (tx) => {
      const run = await this.lock(tx, runId);
      if (!run || !['RUNNING', 'WAITING'].includes(run.status)) throw new AppError(409, 'APPROVAL_CLOSED');
      const { count } = await tx.workflowStep.updateMany({ where: { id: stepId, runId, type: 'approval', status: 'WAITING' }, data: { status: 'COMPLETE', handle: approve ? 'yes' : 'no', output: { approved: approve, in_time: userId !== null }, decidedById: userId, finishedAt: new Date() } });
      if (!count) throw new AppError(409, 'APPROVAL_CLOSED');
      await tx.workflowRun.update({ where: { id: runId }, data: { status: 'RUNNING', wakeAt: null } });
    });
    await this.starter.wake(orgId, runId);
  }

  async stop(orgId: string, runId: string) {
    await this.db.tenant(orgId, async (tx) => {
      const run = await this.lock(tx, runId);
      if (!run) throw new AppError(404, 'NOT_FOUND');
      if (!['RUNNING', 'WAITING'].includes(run.status)) return;
      await tx.workflowStep.updateMany({ where: { runId, status: { in: ['WAITING', 'LOOPING'] } }, data: { status: 'FAILED', finishedAt: new Date() } });
      await tx.workflowRun.update({ where: { id: runId }, data: { status: 'STOPPED', finishedAt: new Date(), wakeAt: null } });
    });
  }

  /** Goes on from the step that failed. What was done before is not done again. */
  async retry(orgId: string, runId: string) {
    await this.db.tenant(orgId, async (tx) => {
      const run = await this.lock(tx, runId);
      if (!run) throw new AppError(404, 'NOT_FOUND');
      const failed = await tx.workflowStep.findMany({ where: { runId, status: 'FAILED', handle: null } });
      if (run.status !== 'FAILED' || !failed.length) throw new AppError(409, 'WF_INACTIVE');
      await tx.workflowStep.deleteMany({ where: { id: { in: failed.map((s) => s.id) } } });
      await tx.workflowRun.update({ where: { id: runId }, data: { status: 'RUNNING', errorCode: null, errorText: null, finishedAt: null, busyUntil: null } });
    });
    await this.starter.wake(orgId, runId);
  }

  // --- Everything that is due ---

  async sweep(now = new Date()) {
    // Schedules. Whoever moves the time forward starts the run, so two processes cannot both do it.
    const due = await this.db.system.workflow.findMany({ where: { isActive: true, nextRunAt: { lte: now } }, include: { versions: { orderBy: { number: 'desc' }, take: 1 } }, take: 500 });
    for (const w of due) {
      const config = (w.versions[0]!.definition as unknown as WorkflowDefinition).nodes.find((n) => isTrigger(n.type))!.config as NodeConfig<'schedule'>;
      const { count } = await this.db.system.workflow.updateMany({ where: { id: w.id, isActive: true, nextRunAt: w.nextRunAt }, data: { nextRunAt: nextTime(config, now) } });
      if (count) await this.starter.start(w, { trigger: 'schedule', input: { time: w.nextRunAt!.toISOString() }, dedupeKey: `time-${w.nextRunAt!.toISOString()}` }).catch((e: Error) => this.logger.warn({ workflowId: w.id, err: e.message }, 'scheduled workflow did not start'));
    }
    // Waits that are over. An approval nobody gave counts as declined.
    const over = await this.db.system.workflowStep.findMany({ where: { status: 'WAITING', wakeAt: { lte: now }, run: { status: { in: ['WAITING', 'RUNNING'] } } }, take: 500, orderBy: { wakeAt: 'asc' } });
    for (const s of over) {
      if (s.type === 'approval') { await this.decide(s.organizationId, s.runId, s.id, false, null).catch(() => undefined); continue; }
      const woken = await this.db.tenant(s.organizationId, async (tx) => {
        const run = await this.lock(tx, s.runId);
        if (!run || !['WAITING', 'RUNNING'].includes(run.status)) return false;
        const { count } = await tx.workflowStep.updateMany({ where: { id: s.id, status: 'WAITING' }, data: { status: 'COMPLETE', handle: 'out', output: {}, finishedAt: now } });
        if (count) await tx.workflowRun.update({ where: { id: run.id }, data: { status: 'RUNNING', wakeAt: null } });
        return count > 0;
      });
      if (woken) await this.starter.wake(s.organizationId, s.runId);
    }
    // Runs whose process died, or whose job was lost.
    const lost = await this.db.system.workflowRun.findMany({ where: { status: 'RUNNING', updatedAt: { lt: new Date(now.getTime() - 20_000) }, OR: [{ busyUntil: null }, { busyUntil: { lt: now } }] }, take: 500, select: { id: true, organizationId: true } });
    for (const r of lost) await this.starter.wake(r.organizationId, r.id);
    const old = await this.db.system.workflowRun.deleteMany({ where: { status: { in: ['COMPLETE', 'FAILED', 'STOPPED'] }, finishedAt: { lt: new Date(now.getTime() - KEEP_DAYS * 86_400_000) } } });
    return { started: due.length, woken: over.length, lost: lost.length, old: old.count };
  }
}

/** Plain JSON without the zero bytes Postgres refuses. */
const clean = (v: unknown) => JSON.parse(JSON.stringify(v ?? null).replaceAll('\\u0000', '')) as Prisma.InputJsonValue;
const cut = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'string' && x.length > MAX_SHOWN ? `${x.slice(0, MAX_SHOWN)}…` : x]));

function explain(error: unknown): Problem {
  if (error instanceof IntegrationError) return { code: error.code, text: error.detail, temporary: error.temporary };
  if (error instanceof AiError) return { code: error.code, text: '', temporary: error.code === 'AI_BUSY' || error.code === 'AI_UNAVAILABLE' };
  if (error instanceof InsufficientCreditsError) return { code: 'INSUFFICIENT_CREDITS', text: '', temporary: false };
  if (error instanceof AppError) { const said = (error.details as { field: string; message: string }[] | undefined)?.find((d) => d.field === 'said')?.message ?? ''; return { code: error.code, text: said, temporary: false }; }
  return { code: 'INTERNAL', text: '', temporary: false };
}
