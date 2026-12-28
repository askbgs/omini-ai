import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { JOB_DEFAULTS, QUEUES, type EmailJob, type EmailMessage, type Env } from '@omniai/shared/server';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { ENV, LOGGER, REDIS } from '../../common/infra.module.js';

@Injectable()
export class MailService implements OnApplicationShutdown {
  private readonly queue: Queue<EmailJob>;
  readonly enabled: boolean;

  constructor(@Inject(REDIS) redis: Redis, @Inject(ENV) env: Env, @Inject(LOGGER) private readonly logger: Logger) {
    this.queue = new Queue(QUEUES.email, { connection: redis, defaultJobOptions: JOB_DEFAULTS });
    this.enabled = env.EMAIL_TRANSPORT !== 'disabled';
  }

  /** Call after the transaction commits. A queue outage must not undo a sign-up: the user can resend. */
  async send(message: EmailMessage, jobId: string, requestId: string): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      await this.queue.add(message.template, { ...message, requestId }, { jobId });
      return true;
    } catch (error) {
      this.logger.error({ requestId, template: message.template, err: (error as Error).message }, 'could not queue email');
      return false;
    }
  }

  async onApplicationShutdown() {
    await this.queue.close().catch(() => undefined);
  }
}
