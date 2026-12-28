import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { canEmailCustomers, EMAIL_SETTING, JOB_DEFAULTS, QUEUES, readEmailSettings, type EmailJob, type EmailMessage, type Env } from '@omniai/shared/server';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { Database, ENV, LOGGER, REDIS } from '../../common/infra.module.js';

@Injectable()
export class MailService implements OnApplicationShutdown {
  private readonly queue: Queue<EmailJob>;

  constructor(@Inject(REDIS) redis: Redis, @Inject(ENV) private readonly env: Env, private readonly db: Database, @Inject(LOGGER) private readonly logger: Logger) {
    this.queue = new Queue(QUEUES.email, { connection: redis, defaultJobOptions: JOB_DEFAULTS });
  }

  async saved() {
    return readEmailSettings((await this.db.system.systemSetting.findUnique({ where: { key: EMAIL_SETTING } }))?.value);
  }

  /** Whether customers can be emailed right now. An administrator can change this while the API runs. */
  async enabled(): Promise<boolean> {
    return canEmailCustomers(this.env, await this.saved());
  }

  /** Call after the transaction commits. A queue outage must not undo a sign-up: the user can resend. */
  async send(message: EmailMessage, jobId: string, requestId: string): Promise<boolean> {
    try {
      if (!(await this.enabled())) return false;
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
