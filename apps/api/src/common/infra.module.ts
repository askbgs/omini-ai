import { Global, Module, type OnApplicationShutdown, Inject, Injectable } from '@nestjs/common';
import { createPrisma, withTenant, type PrismaClient, type Tx } from '@omniai/database';
import { loadEnv, type Env } from '@omniai/shared/server';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { createLogger } from './logger.js';

export const ENV = Symbol('ENV');
export const PRISMA = Symbol('PRISMA');
export const REDIS = Symbol('REDIS');
export const LOGGER = Symbol('LOGGER');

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
    { provide: ENV, useFactory: () => loadEnv() },
    { provide: LOGGER, inject: [ENV], useFactory: (env: Env) => createLogger(env.LOG_LEVEL) },
    { provide: PRISMA, inject: [ENV], useFactory: (env: Env) => createPrisma(env.DATABASE_URL) },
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
  exports: [Database, ENV, LOGGER, PRISMA, REDIS],
})
export class InfraModule implements OnApplicationShutdown {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient, @Inject(REDIS) private readonly redis: Redis) {}
  async onApplicationShutdown() {
    await Promise.allSettled([this.prisma.$disconnect(), this.redis.quit()]);
  }
}
