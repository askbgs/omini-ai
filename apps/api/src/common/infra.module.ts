import { Global, Module, type OnApplicationShutdown, Inject, Injectable } from '@nestjs/common';
import { createPrisma, ErrorLog, withTenant, type PrismaClient, type Tx } from '@omniai/database';
import { loadEnv, type Env } from '@omniai/shared/server';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { createLogger } from './logger.js';
import { Metrics } from './metrics.js';
import { ENV, ERRORS, LOGGER, PRISMA, REDIS } from './tokens.js';


export { ENV, ERRORS, LOGGER, PRISMA, REDIS };

@Injectable()
export class Database {
  constructor(@Inject(PRISMA) readonly system: PrismaClient) {}

  /**
   * Workspace-scoped work. Row-level security applies inside.
   * `system` skips RLS and is only for sign-in, sign-up and other pre-tenant flows.
   */
  tenant<T>(organizationId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withTenant(this.system, organizationId, fn);
  }
}

@Global()
@Module({
  providers: [
    Database,
    Metrics,
    { provide: ENV, useFactory: () => loadEnv() },
    { provide: ERRORS, useFactory: () => new ErrorLog('api') },
    { provide: LOGGER, inject: [ENV, ERRORS], useFactory: (env: Env, errors: ErrorLog) => createLogger(env.LOG_LEVEL, errors) },
    { provide: PRISMA, inject: [ENV, ERRORS], useFactory: (env: Env, errors: ErrorLog) => { const prisma = createPrisma(env.DATABASE_URL); errors.start(prisma); return prisma; } },
    {
      provide: REDIS,
      inject: [ENV, LOGGER],
      useFactory: (env: Env, logger: Logger) => {
        // family 0: Railway's private network may resolve to IPv6 only.
        const redis = new Redis(env.REDIS_URL, { family: 0, maxRetriesPerRequest: 1 });
        redis.on('error', (error: Error) => logger.error({ err: error.message }, 'redis error'));
        return redis;
      },
    },
  ],
  exports: [Database, ENV, ERRORS, Metrics, LOGGER, PRISMA, REDIS],
})
export class InfraModule implements OnApplicationShutdown {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient, @Inject(REDIS) private readonly redis: Redis, @Inject(ERRORS) private readonly errors: ErrorLog, private readonly metrics: Metrics) {}
  async onApplicationShutdown() {
    await Promise.allSettled([this.errors.stop(), this.metrics.close()]);
    await Promise.allSettled([this.prisma.$disconnect(), this.redis.quit()]);
  }
}
