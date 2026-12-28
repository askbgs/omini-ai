import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { AppError } from './errors.js';
import type { RateLimitRule } from './context.js';
import { LOGGER, REDIS } from './infra.module.js';

const SCRIPT = `local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {n, redis.call('TTL', KEYS[1])}`;

@Injectable()
export class RateLimiter {
  constructor(@Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger) {}

  /** `strict` routes (sign-in and similar) refuse to run uncounted if Redis is down. */
  async hit(key: string, rule: RateLimitRule, strict: boolean): Promise<void> {
    let count: number, ttl: number;
    try {
      [count, ttl] = (await this.redis.eval(SCRIPT, 1, `rl:${key}`, rule.windowSec)) as [number, number];
    } catch (error) {
      this.logger.error({ err: (error as Error).message }, 'rate limiter unavailable');
      if (strict) throw new AppError(503, 'SERVICE_UNAVAILABLE');
      return;
    }
    if (count > rule.limit) throw new AppError(429, 'RATE_LIMITED', { retryAfterSec: ttl });
  }
}
