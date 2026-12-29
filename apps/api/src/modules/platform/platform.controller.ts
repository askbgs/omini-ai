import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { adminUsageSchema, platformSettingsSchema, staffRoleSchema, suspendSchema, userListSchema } from '@omniai/shared';
import type { z } from 'zod';
import { Ctx, PlatformAdmin, Public, type AuthedContext } from '../../common/context.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { PlatformService } from './platform.service.js';
import { Switchboard } from './switchboard.js';

const Id = () => Param('id', ParseUUIDPipe);
type Out<S extends z.ZodType> = z.output<S>;

@ApiTags('platform')
@Controller('platform')
export class PlatformController {
  constructor(private readonly switches: Switchboard) {}
  /** What the sign-up page has to know. */
  @Public() @Get() async open() { return { registration: (await this.switches.settings()).registration }; }
}

/** Class: what support staff may do. Whatever changes something names a stronger right. */
@ApiTags('admin')
@PlatformAdmin('view')
@Controller('admin')
export class PlatformAdminController {
  constructor(private readonly platform: PlatformService) {}

  @Get('overview') overview() { return this.platform.overview(); }
  @Get('jobs') jobs() { return this.platform.jobs(); }
  @Get('usage') @PlatformAdmin('billing') usage(@Query(new ZodPipe(adminUsageSchema)) { days }: Out<typeof adminUsageSchema>) { return this.platform.usage(days); }

  @Get('users') users(@Query(new ZodPipe(userListSchema)) q: Out<typeof userListSchema>) { return this.platform.users(q.q, q.filter, q.cursor); }
  @Get('users/:id') user(@Id() id: string) { return this.platform.user(id); }
  /** Logs the person out everywhere. Their scheduled tasks stop, too. */
  @Post('users/:id/suspend') @HttpCode(204) @PlatformAdmin('users') @DocBody(suspendSchema) suspend(@Ctx() ctx: AuthedContext, @Id() id: string, @Body(new ZodPipe(suspendSchema)) { reason }: Out<typeof suspendSchema>) { return this.platform.suspendUser(ctx, id, reason); }
  @Post('users/:id/unsuspend') @HttpCode(204) @PlatformAdmin('users') unsuspend(@Ctx() ctx: AuthedContext, @Id() id: string) { return this.platform.suspendUser(ctx, id, null); }
  @Post('users/:id/logout') @HttpCode(204) @PlatformAdmin('users') logout(@Ctx() ctx: AuthedContext, @Id() id: string) { return this.platform.logoutUser(ctx, id); }
  @Post('users/:id/confirm') @HttpCode(204) @PlatformAdmin('users') confirm(@Ctx() ctx: AuthedContext, @Id() id: string) { return this.platform.confirmUser(ctx, id); }
  /** Make sure who is asking before you do this. */
  @Post('users/:id/two-step/reset') @HttpCode(204) @PlatformAdmin('users') resetTwoStep(@Ctx() ctx: AuthedContext, @Id() id: string) { return this.platform.resetTwoStep(ctx, id); }
  @Put('users/:id/role') @HttpCode(204) @PlatformAdmin('staff') @DocBody(staffRoleSchema) role(@Ctx() ctx: AuthedContext, @Id() id: string, @Body(new ZodPipe(staffRoleSchema)) { role }: Out<typeof staffRoleSchema>) { return this.platform.setStaffRole(ctx, id, role); }

  @Get('workspaces/:id') workspace(@Id() id: string) { return this.platform.workspace(id); }
  /** Nobody can use it, and nothing runs in it. Payments go on until its plan is changed. */
  @Post('workspaces/:id/suspend') @HttpCode(204) @PlatformAdmin('users') @DocBody(suspendSchema) suspendWorkspace(@Ctx() ctx: AuthedContext, @Id() id: string, @Body(new ZodPipe(suspendSchema)) { reason }: Out<typeof suspendSchema>) { return this.platform.suspendWorkspace(ctx, id, reason); }
  @Post('workspaces/:id/unsuspend') @HttpCode(204) @PlatformAdmin('users') unsuspendWorkspace(@Ctx() ctx: AuthedContext, @Id() id: string) { return this.platform.suspendWorkspace(ctx, id, null); }

  @Get('platform') @PlatformAdmin('settings') settings() { return this.platform.settings(); }
  @Put('platform') @HttpCode(204) @PlatformAdmin('settings') @DocBody(platformSettingsSchema) save(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(platformSettingsSchema)) body: Out<typeof platformSettingsSchema>) { return this.platform.saveSettings(ctx, body); }
}
