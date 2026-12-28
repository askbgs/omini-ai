import { Inject, Injectable, type BeforeApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { QUEUES } from '@omniai/shared/server';
import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { LOGGER, REDIS } from '../../common/infra.module.js';
import { BillingService } from './billing.service.js';

/** Wakes the billing service every five minutes. */
@Injectable()
export class BillingClock implements OnModuleInit, BeforeApplicationShutdown {
  private queue?: Queue;
  private worker?: Worker;
  private workerRedis?: Redis;
  constructor(private readonly billing: BillingService, @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger) {}
  onModuleInit() {
    this.queue = new Queue(QUEUES.billing, { connection: this.redis, defaultJobOptions: { removeOnComplete: true, removeOnFail: true } });
    this.workerRedis = this.redis.duplicate({ maxRetriesPerRequest: null }).on('error', () => undefined);
    this.worker = new Worker(QUEUES.billing, () => this.billing.sweep(), { connection: this.workerRedis, lockDuration: 120_000 });
    this.worker.on('failed', (_, error) => this.logger.error({ err: error.message }, 'billing sweep failed'));
    this.worker.on('error', () => undefined); // the main connection already logs outages
    void this.queue.upsertJobScheduler('sweep', { every: 300_000 }, { name: 'sweep', data: {} }).catch((e: Error) => this.logger.error({ err: e.message }, 'could not schedule the billing sweep'));
  }
  async beforeApplicationShutdown() {
    await Promise.race([this.worker?.close().catch(() => undefined), new Promise((r) => setTimeout(r, 20_000).unref())]);
    this.workerRedis?.disconnect();
    await this.queue?.close().catch(() => undefined);
  }
}
