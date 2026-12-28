import type { LoggerService } from '@nestjs/common';
import { pino, type Logger } from 'pino';

export const createLogger = (level: string): Logger =>
  pino({
    level,
    base: { service: 'api' },
    redact: ['*.password', '*.token', '*.cookie', '*.authorization', 'req.headers'],
  });

/** Sends Nest's own messages through the same structured logger. */
export class NestLogger implements LoggerService {
  constructor(private readonly logger: Logger) {}
  log(message: unknown, context?: string) { this.logger.debug({ context }, String(message)); }
  warn(message: unknown, context?: string) { this.logger.warn({ context }, String(message)); }
  error(message: unknown, stack?: string, context?: string) { this.logger.error({ context, stack }, String(message)); }
}
