import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { ErrorLog } from '@omniai/database';
import { clientErrorSchema, errorListSchema } from '@omniai/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { Ctx, PlatformAdmin, Public, RateLimit, type RequestContext } from '../../common/context.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { ERRORS } from '../../common/infra.module.js';
import { MonitoringService } from './monitoring.service.js';

@ApiTags('platform')
@Public()
@Controller()
export class StatusController {
  constructor(private readonly monitoring: MonitoringService, @Inject(ERRORS) private readonly log: ErrorLog) {}
  /** 200 when web, API, database, Redis and worker all answer, 503 otherwise. For a watch from outside, such as UptimeRobot. */
  @Get('status') @RateLimit(20, 60) async status(@Res({ passthrough: true }) res: Response) { const ok = await this.monitoring.status(); if (!ok) res.status(503); return { status: ok ? 'ok' : 'degraded' }; }
  /** Errors in pages. Anyone can send them, so they are cleaned, limited, and believed only so far. */
  @Post('client-errors') @HttpCode(204) @RateLimit(4, 60) @DocBody(clientErrorSchema)
  report(@Ctx() ctx: RequestContext, @Body(new ZodPipe(clientErrorSchema)) { service, ...e }: z.output<typeof clientErrorSchema>) { this.log.record({ ...e, requestId: ctx.requestId }, service); }
}

@ApiTags('admin')
@PlatformAdmin('view')
@Controller('admin')
export class MonitoringController {
  constructor(private readonly monitoring: MonitoringService) {}
  @Get('health') health() { return this.monitoring.health(); }
  @Get('errors') errors(@Query(new ZodPipe(errorListSchema)) { state }: z.output<typeof errorListSchema>) { return this.monitoring.errors(state); }
  /** If it happens again, it is open again. */
  @Post('errors/:id/solve') @HttpCode(204) @PlatformAdmin('settings') solve(@Param('id', ParseUUIDPipe) id: string) { return this.monitoring.solve(id); }
}
