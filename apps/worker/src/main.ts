/**
 * Background jobs. Safe to run several copies: BullMQ gives each job to one worker, and the
 * maintenance schedule is stored in Redis, so no separate scheduler service is needed.
 */
import { createServer } from 'node:http';
import { AiError, resolveProvider, syncMediaModels, syncModels } from '@omniai/ai';
import { createPrisma, ErrorLog, safeError, waitForMigrations } from '@omniai/database';
import { aiConfig, EMAIL_SETTING, JOB_DEFAULTS, loadEnv, QUEUES, readEmailSettings, Storage, type EmailJob, type Env, type KnowledgeJob, type MediaJob } from '@omniai/shared/server';
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { BACKUP_SETTING, type BackupState } from '@omniai/shared';
import { backUp } from './backup.js';
import { deliverEmail } from './email.js';
import { indexDocument } from './knowledge.js';
import { checkGeneration, startGeneration, sweepMedia } from './media.js';
import { runMaintenance } from './maintenance.js';

let env: Env;
try {
  env = loadEnv();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const errors = new ErrorLog('worker');
const logger = pino({ level: env.LOG_LEVEL, base: { service: 'worker' }, serializers: { err: safeError }, hooks: errors.hooks });
await waitForMigrations(env.DATABASE_URL);
const prisma = createPrisma(env.DATABASE_URL, env.WORKER_CONCURRENCY + 1);
errors.start(prisma);
const connection = new Redis(env.REDIS_URL, { family: 0, maxRetriesPerRequest: null });
connection.on('error', (error: Error) => logger.error({ err: error.message }, 'redis error'));

const deadLetter = new Queue(QUEUES.deadLetter, { connection });
const maintenance = new Queue(QUEUES.maintenance, { connection });
const knowledge = new Queue<KnowledgeJob>(QUEUES.knowledge, { connection, defaultJobOptions: JOB_DEFAULTS });
await maintenance.upsertJobScheduler('hourly', { every: 3_600_000 }, { name: 'cleanup', opts: { removeOnComplete: true, removeOnFail: 20 } });
const storage = Storage.from(env);
const media = new Queue<MediaJob>(QUEUES.media, { connection, defaultJobOptions: { ...JOB_DEFAULTS, attempts: 1 } });
const mediaDeps = storage && { prisma, env, storage, queue: media, logger };
if (storage) await maintenance.upsertJobScheduler('media', { every: 5 * 60_000 }, { name: 'media-sweep', opts: { removeOnComplete: true, removeOnFail: 20 } });
// Two in the morning in Sri Lanka.
if (storage && env.AI_ENCRYPTION_KEY) await maintenance.upsertJobScheduler('backup', { pattern: '0 30 20 * * *', tz: 'UTC' }, { name: 'backup', opts: { attempts: 3, backoff: { type: 'fixed', delay: 600_000 }, removeOnComplete: true, removeOnFail: 20 } });
// Keeps prices current: charges are based on them when the provider reports no cost.
await maintenance.upsertJobScheduler('models', { every: 6 * 3_600_000 }, { name: 'sync-models', opts: { removeOnComplete: true, removeOnFail: 20 } });

async function refreshModels() {
  try {
    const provider = await resolveProvider(prisma, aiConfig(env));
    const models = await syncModels(prisma, provider);
    // Chat must not depend on the picture and video lists.
    const media = await syncMediaModels(prisma, provider).catch((e: Error) => ({ error: e.message }));
    return { ...models, media };
  } catch (error) {
    if (error instanceof AiError && error.code === 'AI_NOT_CONFIGURED') return { skipped: error.message };
    throw error;
  }
}

/** Nothing for the last day: a new installation, or a night on which something was in the way. */
async function backupMissing() {
  if (!storage || !env.AI_ENCRYPTION_KEY) return false;
  const row = await prisma.systemSetting.findUnique({ where: { key: BACKUP_SETTING } }), last = (row?.value as unknown as BackupState | undefined)?.items[0];
  return !last || Date.now() - new Date(last.at).getTime() > 25 * 3_600_000;
}
const chores: Record<string, () => Promise<object>> = {
  cleanup: async () => {
    if (await backupMissing()) await maintenance.add('backup', {}, { jobId: 'missing-backup', removeOnComplete: true, removeOnFail: true });
    return runMaintenance(prisma, knowledge);
  },
  'sync-models': refreshModels, 'media-sweep': () => sweepMedia(mediaDeps!), backup: () => backUp(prisma, storage!, env),
};

const workers = [
  new Worker<EmailJob>(QUEUES.email, async (job) => {
    // Read for every job, so a change in the admin page takes effect at once.
    const row = await prisma.systemSetting.findUnique({ where: { key: EMAIL_SETTING } });
    await deliverEmail(env, readEmailSettings(row?.value), job.data, job.id!);
  }, { connection, concurrency: env.WORKER_CONCURRENCY }),
  new Worker<KnowledgeJob>(QUEUES.knowledge, async (job) => {
    const result = await indexDocument(prisma, env, job.data, { number: job.attemptsMade, last: job.attemptsMade + 1 >= (job.opts.attempts ?? 1) });
    logger['failed' in result ? 'warn' : 'info']({ documentId: job.data.documentId, requestId: job.data.requestId, ...result }, 'document processed');
  }, { connection, concurrency: Math.max(1, Math.ceil(env.WORKER_CONCURRENCY / 2)), lockDuration: 120_000 }),
  ...(mediaDeps ? [new Worker<MediaJob>(QUEUES.media, async (job) => {
    if (job.name === 'start') await startGeneration(mediaDeps, job.data);
    else await checkGeneration(mediaDeps, job.data, { last: job.attemptsMade + 1 >= (job.opts.attempts ?? 1) });
  }, { connection, concurrency: Math.max(2, env.WORKER_CONCURRENCY), lockDuration: 120_000 })] : []),
  new Worker(QUEUES.maintenance, async (job) => {
    const work = chores[job.name];
    if (!work) throw new Error(`this version does not know the job ${job.name}`); // seen while an older and a newer version run side by side
    logger.info(await work(), `${job.name} done`);
  }, { connection }),
];

const requestIdOf = (job?: Job) => (job?.data as { requestId?: string } | undefined)?.requestId;

for (const worker of workers) {
  worker.on('error', (error) => logger.error({ queue: worker.name, err: error.message }, 'worker error'));
  worker.on('completed', (job) => logger.info({ queue: worker.name, jobId: job.id, job: job.name, requestId: requestIdOf(job) }, 'job done'));
  worker.on('failed', (job, error) => {
    const final = !job || error.name === 'UnrecoverableError' || job.attemptsMade >= (job.opts.attempts ?? 1);
    logger[final ? 'error' : 'warn']({ queue: worker.name, jobId: job?.id, job: job?.name, attempt: job?.attemptsMade, requestId: requestIdOf(job), err: error }, 'job failed');
    // Kept for inspection without the payload, because email payloads contain sign-in links.
    if (final && job) {
      deadLetter
        .add(job.name, { queue: worker.name, jobId: job.id, reason: error.message, requestId: requestIdOf(job), failedAt: new Date().toISOString() }, { removeOnFail: false })
        .catch((e: Error) => logger.error({ err: e.message }, 'dead-letter write failed'));
    }
  });
}

const health = createServer((_, res) => {
  const ok = connection.status === 'ready' && workers.every((w) => w.isRunning());
  res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' }).end(JSON.stringify({ status: ok ? 'ok' : 'degraded' }));
}).listen(env.PORT ?? 4001);

logger.info({ transport: env.EMAIL_TRANSPORT, storage: !!storage }, 'worker ready');
storage?.check().then((r) => logger[r.link && !r.open ? 'info' : 'error'](r, r.open ? 'STORAGE IS PUBLIC: anyone can read files without a link' : r.link ? 'storage works' : 'storage links do not work'))
  .catch((e: Error) => logger.error({ err: e.message }, 'storage does not work'));
// After an update that added these lists, do not wait hours for them.
if (!(await prisma.mediaModel.count())) await maintenance.add('sync-models', {}, { jobId: 'first-media-sync', removeOnComplete: true, removeOnFail: true });

if (await backupMissing()) await maintenance.add('backup', {}, { jobId: 'missing-backup', removeOnComplete: true, removeOnFail: true });

for (const event of ['uncaughtException', 'unhandledRejection'] as const) process.once(event, (err: unknown) => {
  logger.fatal({ err }, event);
  void Promise.race([errors.flush(), new Promise((r) => setTimeout(r, 3000))]).finally(() => process.exit(1));
});

async function stop() {
  await Promise.allSettled(workers.map((w) => w.close())); // lets running jobs finish
  await Promise.allSettled([deadLetter.close(), maintenance.close(), knowledge.close(), media.close()]);
  await errors.stop();
  await Promise.allSettled([prisma.$disconnect(), connection.quit()]);
  health.close();
  process.exit(0);
}
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
