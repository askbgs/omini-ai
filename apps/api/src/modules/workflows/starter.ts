import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Prisma, type Workflow } from '@omniai/database';
import type { NodeConfig, TriggerType, WorkflowDefinition } from '@omniai/shared';
import { QUEUES, type WorkflowJob } from '@omniai/shared/server';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { AppError } from '../../common/errors.js';
import { Database, LOGGER, REDIS } from '../../common/infra.module.js';
import { Switchboard } from '../platform/switchboard.js';

const RUNS_PER_HOUR = 300;
const MAX_INPUT = 200_000;
export interface WhatsappEvent { text: string; name: string; phone: string; contact_id: string; conversation_id: string; kind: string; message_id: string }

/** The one way into a workflow. Knows nothing about what happens afterwards, so other modules can start workflows without depending on them. */
@Injectable()
export class WorkflowStarter implements OnApplicationShutdown {
  readonly queue: Queue<WorkflowJob>;
  constructor(private readonly db: Database, private readonly switches: Switchboard, @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger) {
    this.queue = new Queue(QUEUES.workflows, { connection: redis, defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: true, removeOnFail: true } });
  }
  async onApplicationShutdown() { await this.queue.close().catch(() => undefined); }

  async start(w: Pick<Workflow, 'id' | 'organizationId' | 'version' | 'name'>, o: { trigger: TriggerType; input: unknown; userId?: string; draft?: WorkflowDefinition; dedupeKey?: string }): Promise<string | null> {
    const input = JSON.stringify(o.input).replaceAll('\\u0000', '');
    if (input.length > MAX_INPUT) throw new AppError(413, 'WF_TOO_LARGE');
    if (!(await this.switches.mayWork(w.organizationId, 'workflows'))) throw new AppError(403, 'WF_INACTIVE');
    await this.limit(w);
    const [run] = await this.db.tenant(w.organizationId, (tx) => tx.workflowRun.createManyAndReturn({
      data: [{ organizationId: w.organizationId, workflowId: w.id, startedById: o.userId, version: o.draft ? null : w.version, definition: o.draft as Prisma.InputJsonValue | undefined, trigger: o.trigger, input: JSON.parse(input) as Prisma.InputJsonValue, dedupeKey: o.dedupeKey }],
      skipDuplicates: true, select: { id: true },
    }));
    if (!run) return null;
    await this.wake(w.organizationId, run.id);
    return run.id;
  }

  /** If Redis is away, the sweep finds the run. */
  async wake(organizationId: string, runId: string) {
    await this.queue.add('run', { organizationId, runId }).catch((e: Error) => this.logger.error({ runId, err: e.message }, 'could not queue a workflow run'));
  }

  /** Also what ends two workflows that keep starting each other. */
  private async limit(w: Pick<Workflow, 'id' | 'organizationId' | 'name'>) {
    const hour = `wf:runs:${w.id}:${Math.floor(Date.now() / 3_600_000)}`;
    const n = await this.redis.incr(hour);
    if (n === 1) await this.redis.expire(hour, 3700);
    if (n <= RUNS_PER_HOUR) return;
    if (n === RUNS_PER_HOUR + 1) await this.notify(w.organizationId, 'workflow.tooMany', { name: w.name });
    throw new AppError(429, 'WF_TOO_MANY_RUNS');
  }

  /** A customer wrote. Returns whether a workflow takes care of it, so the assistant stays silent. */
  async whatsapp(organizationId: string, numberId: string, event: WhatsappEvent): Promise<boolean> {
    const flows = await this.db.tenant(organizationId, (tx) => tx.workflow.findMany({ where: { isActive: true, trigger: 'whatsapp_in' }, include: { versions: { orderBy: { number: 'desc' }, take: 1 } }, take: 20 }));
    let quiet = false;
    for (const w of flows) {
      const c = (w.versions[0]!.definition as unknown as WorkflowDefinition).nodes.find((n) => n.type === 'whatsapp_in')!.config as NodeConfig<'whatsapp_in'>;
      const text = event.text.toLowerCase(), words = c.words.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
      if ((c.numberId && c.numberId !== numberId) || (words.length && !words.some((x) => text.includes(x)))) continue;
      try { await this.start(w, { trigger: 'whatsapp_in', input: event, dedupeKey: event.message_id }); quiet ||= c.quiet; } catch (error) {
        // The assistant answers instead, so the customer is not left alone.
        this.logger.warn({ workflowId: w.id, err: (error as Error).message }, 'WhatsApp message did not start its workflow');
      }
    }
    return quiet;
  }

  async notify(organizationId: string, type: string, params: Record<string, string>, everyone = false) {
    const members = await this.db.system.organizationMember.findMany({ where: { organizationId, role: { permissions: { some: { permissionKey: everyone ? 'workflows.use' : 'workflows.manage' } } } }, select: { userId: true }, take: 200 });
    if (members.length) await this.db.system.notification.createMany({ data: members.map(({ userId }) => ({ userId, type, params })) });
  }
}
