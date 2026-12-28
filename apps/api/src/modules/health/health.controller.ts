import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { Redis } from 'ioredis';
import { Public } from '../../common/context.js';
import { Database, REDIS } from '../../common/infra.module.js';

const within = <T>(p: Promise<T>, ms = 2000) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms).unref())]);

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly db: Database, @Inject(REDIS) private readonly redis: Redis) {}

  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Get(['', 'ready'])
  async ready(@Res({ passthrough: true }) res: Response) {
    const [database, redis] = (await Promise.allSettled([within(this.db.system.$queryRaw`SELECT 1`), within(this.redis.ping())])).map((r) => r.status === 'fulfilled');
    if (!database || !redis) res.status(503);
    return { status: database && redis ? 'ok' : 'degraded', database, redis };
  }
}
