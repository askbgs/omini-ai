import { Body, Controller, Get, HttpCode, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { deleteAccountSchema } from '@omniai/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { Ctx, RateLimit, type AuthedContext } from '../../common/context.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { SessionService } from '../auth/session.service.js';
import { AccountService } from './account.service.js';

@ApiTags('users')
@Controller('users/me')
export class AccountController {
  constructor(private readonly account: AccountService, private readonly sessions: SessionService) {}

  /** What would happen to each workspace. */
  @Get('delete') preview(@Ctx() ctx: AuthedContext) { return this.account.preview(ctx); }
  /** For good. Needs the password, and a code where two-step login is on. */
  @Post('delete') @HttpCode(204) @RateLimit(10, 900) @DocBody(deleteAccountSchema)
  async remove(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(deleteAccountSchema)) body: z.output<typeof deleteAccountSchema>, @Res({ passthrough: true }) res: Response) {
    await this.account.remove(ctx, body);
    this.sessions.clearCookie(res);
  }
}
