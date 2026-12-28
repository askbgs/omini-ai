import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { connectionSchema, googleAppSchema, googleStartSchema } from '@omniai/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { Ctx, PlatformAdmin, RateLimit, RequirePermission, type AuthedContext, type OrgContext } from '../../common/context.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { IntegrationsService } from './integrations.service.js';

const Id = () => Param('id', ParseUUIDPipe);

/** Google returns here by redirect, so there is no workspace header. The stored state knows the workspace. */
@ApiTags('integrations')
@Controller('integrations/google/callback')
export class GoogleCallbackController {
  constructor(private readonly integrations: IntegrationsService) {}
  @Get()
  @RateLimit(20, 600)
  async callback(@Ctx() ctx: AuthedContext, @Query() query: Record<string, unknown>, @Res() res: Response) { res.redirect(302, await this.integrations.googleFinish(ctx, query)); }
}

@ApiTags('integrations')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('integrations.manage')
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get()
  overview(@Ctx() ctx: OrgContext) { return this.integrations.overview(ctx); }

  @Post()
  @RateLimit(20, 600)
  @DocBody(connectionSchema)
  connect(@Ctx() ctx: OrgContext, @Body(new ZodPipe(connectionSchema)) body: z.output<typeof connectionSchema>) { return this.integrations.connect(ctx, body); }

  /** Returns the address of Google's page where the person gives permission. */
  @Post('google/start')
  @HttpCode(200)
  @RateLimit(20, 600)
  @DocBody(googleStartSchema)
  google(@Ctx() ctx: OrgContext, @Body(new ZodPipe(googleStartSchema)) body: z.output<typeof googleStartSchema>) { return this.integrations.googleStart(ctx, body.services); }

  @Post(':id/test')
  @HttpCode(204)
  @RateLimit(30, 300)
  test(@Ctx() ctx: OrgContext, @Id() id: string) { return this.integrations.test(ctx, id); }

  @Delete(':id')
  @HttpCode(204)
  remove(@Ctx() ctx: OrgContext, @Id() id: string) { return this.integrations.remove(ctx, id); }

  @Get(':id/telegram-chats')
  @RateLimit(30, 300)
  chats(@Ctx() ctx: OrgContext, @Id() id: string) { return this.integrations.telegramChats(ctx, id); }

  @Get(':id/n8n-workflows')
  @RateLimit(30, 300)
  n8n(@Ctx() ctx: OrgContext, @Id() id: string) { return this.integrations.n8nWorkflows(ctx, id); }
}

@ApiTags('admin')
@PlatformAdmin()
@Controller('admin/google')
export class AdminGoogleController {
  constructor(private readonly integrations: IntegrationsService) {}
  @Get()
  overview() { return this.integrations.adminGoogle(); }
  @Put()
  @HttpCode(204)
  @DocBody(googleAppSchema)
  save(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(googleAppSchema)) body: z.output<typeof googleAppSchema>) { return this.integrations.saveGoogle(ctx, body); }
  @Delete()
  @HttpCode(204)
  remove(@Ctx() ctx: AuthedContext) { return this.integrations.removeGoogle(ctx); }
}
