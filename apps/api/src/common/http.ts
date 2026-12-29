import { applyDecorators, Catch, HttpException, Inject, type ArgumentsHost, type ExceptionFilter, type PipeTransform } from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import { AiError } from '@omniai/ai';
import { InsufficientCreditsError } from '@omniai/database';
import type { ErrorCode } from '@omniai/shared';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { z } from 'zod';
import { AppError } from './errors.js';
import { LOGGER } from './infra.module.js';
import type { Metrics } from './metrics.js';

/** Validates and parses input with the same Zod schema the web form uses. */
export class ZodPipe<S extends z.ZodType> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}
  transform(value: unknown) {
    const result = this.schema.safeParse(value ?? {});
    if (result.success) return result.data;
    throw new AppError(400, 'VALIDATION_FAILED', result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  }
}

export const DocBody = (schema: z.ZodType) =>
  applyDecorators(ApiBody({ schema: z.toJSONSchema(schema, { io: 'input', target: 'openapi-3.0', unrepresentable: 'any' }) as object }));

export function contextMiddleware(logger: Logger, metrics: Metrics) {
  return (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.headers['x-request-id'];
    const requestId = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    req.ctx = { requestId, ip: req.ip ?? 'unknown', userAgent: req.headers['user-agent']?.slice(0, 300) ?? null };
    res.setHeader('x-request-id', requestId);
    const start = performance.now();
    res.on('finish', () => {
      if (req.path.startsWith('/health') && res.statusCode < 400) return;
      const ms = performance.now() - start, route = (req.route as { path?: string } | undefined)?.path;
      // Addresses nobody serves are left out: scanners try thousands of them.
      if (route?.startsWith('/')) metrics.hit(`${req.method} ${route.replace('/api/v1', '')}`, res.statusCode, String(res.getHeader('content-type')).startsWith('text/event-stream') ? null : ms);
      logger.info({
        requestId, method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms),
        userId: req.ctx.user?.id, organizationId: req.ctx.org?.id,
      }, 'request');
    });
    next();
  };
}

const BY_STATUS: Record<number, ErrorCode> = { 400: 'VALIDATION_FAILED', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 413: 'FILE_TOO_LARGE', 429: 'RATE_LIMITED' };

@Catch()
export class ErrorFilter implements ExceptionFilter {
  constructor(@Inject(LOGGER) private readonly logger: Logger) {}

  catch(thrown: unknown, host: ArgumentsHost) {
    const error =
      thrown instanceof InsufficientCreditsError ? new AppError(402, 'INSUFFICIENT_CREDITS')
      : thrown instanceof AiError ? new AppError(503, thrown.code)
      : thrown;
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>(), requestId = req.ctx?.requestId;
    // Express body errors (malformed JSON, too large) carry their own 4xx status.
    const raw = error instanceof HttpException ? error.getStatus() : (error as { status?: unknown } | null)?.status;
    const status = typeof raw === 'number' && raw >= 400 && raw < 600 ? raw : 500;
    // An answer we chose to give (AI not set up, a service away) is no mistake in the program.
    if (status >= 500) this.logger[error instanceof AppError ? 'warn' : 'error']({ requestId, place: `${req.method} ${(req.route as { path?: string } | undefined)?.path ?? ''}`, err: error }, 'request failed');
    const code = error instanceof AppError ? error.code : (BY_STATUS[status] ?? (status < 500 ? 'VALIDATION_FAILED' : 'INTERNAL'));
    if (res.headersSent) return void res.end();
    res.status(status).json({ error: { code, details: error instanceof AppError ? error.details : undefined, requestId } });
  }
}
