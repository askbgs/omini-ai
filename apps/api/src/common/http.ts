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

export function contextMiddleware(logger: Logger) {
  return (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.headers['x-request-id'];
    const requestId = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    req.ctx = { requestId, ip: req.ip ?? 'unknown', userAgent: req.headers['user-agent']?.slice(0, 300) ?? null };
    res.setHeader('x-request-id', requestId);
    const start = performance.now();
    res.on('finish', () => {
      if (req.path.startsWith('/health') && res.statusCode < 400) return;
      logger.info({
        requestId, method: req.method, path: req.path, status: res.statusCode, ms: Math.round(performance.now() - start),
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
    const requestId = http.getRequest<Request>().ctx?.requestId;
    // Express body errors (malformed JSON, too large) carry their own 4xx status.
    const raw = error instanceof HttpException ? error.getStatus() : (error as { status?: unknown } | null)?.status;
    const status = typeof raw === 'number' && raw >= 400 && raw < 600 ? raw : 500;
    if (status >= 500) this.logger.error({ requestId, err: error }, 'request failed');
    const code = error instanceof AppError ? error.code : (BY_STATUS[status] ?? (status < 500 ? 'VALIDATION_FAILED' : 'INTERNAL'));
    if (res.headersSent) return void res.end();
    res.status(status).json({ error: { code, details: error instanceof AppError ? error.details : undefined, requestId } });
  }
}
