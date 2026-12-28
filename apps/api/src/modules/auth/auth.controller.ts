import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  changePasswordSchema, forgotPasswordSchema, loginSchema, registerSchema, resetPasswordSchema, tokenSchema, type SessionItem,
} from '@omniai/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { Ctx, Public, RateLimit, type AuthedContext, type RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { Database } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthService } from './auth.service.js';
import { SESSION_COOKIE, SessionService } from './session.service.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  @Post('register')
  @HttpCode(204)
  @Public()
  @RateLimit(5, 3600)
  @DocBody(registerSchema)
  async register(@Ctx() ctx: RequestContext, @Body(new ZodPipe(registerSchema)) body: z.output<typeof registerSchema>, @Res({ passthrough: true }) res: Response) {
    this.sessions.setCookie(res, await this.auth.register(ctx, body));
  }

  @Post('login')
  @HttpCode(204)
  @Public()
  @RateLimit(8, 900)
  @DocBody(loginSchema)
  async login(@Ctx() ctx: RequestContext, @Body(new ZodPipe(loginSchema)) body: z.output<typeof loginSchema>, @Res({ passthrough: true }) res: Response) {
    this.sessions.setCookie(res, await this.auth.login(ctx, body.email, body.password));
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Ctx() ctx: AuthedContext, @Res({ passthrough: true }) res: Response) {
    await this.db.system.session.updateMany({ where: { id: ctx.sessionId }, data: { revokedAt: new Date() } });
    this.sessions.clearCookie(res);
  }

  /** Swaps the session token for a new one and extends the session. */
  @Post('refresh')
  @HttpCode(204)
  async refresh(@Ctx() ctx: AuthedContext, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = await this.sessions.rotate(ctx.sessionId, String(req.cookies[SESSION_COOKIE]));
    if (token) this.sessions.setCookie(res, token);
  }

  @Get('me')
  me(@Ctx() ctx: AuthedContext) {
    return this.auth.me(ctx);
  }

  @Post('forgot-password')
  @HttpCode(204)
  @Public()
  @RateLimit(3, 3600)
  @DocBody(forgotPasswordSchema)
  forgot(@Ctx() ctx: RequestContext, @Body(new ZodPipe(forgotPasswordSchema)) body: z.output<typeof forgotPasswordSchema>) {
    return this.auth.forgotPassword(ctx, body.email);
  }

  @Post('reset-password')
  @HttpCode(204)
  @Public()
  @RateLimit(10, 3600)
  @DocBody(resetPasswordSchema)
  reset(@Ctx() ctx: RequestContext, @Body(new ZodPipe(resetPasswordSchema)) body: z.output<typeof resetPasswordSchema>) {
    return this.auth.resetPassword(ctx, body.token, body.password);
  }

  @Post('change-password')
  @HttpCode(204)
  @RateLimit(5, 900)
  @DocBody(changePasswordSchema)
  change(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(changePasswordSchema)) body: z.output<typeof changePasswordSchema>) {
    return this.auth.changePassword(ctx, body.currentPassword, body.newPassword);
  }

  @Post('verify-email')
  @HttpCode(204)
  @Public()
  @RateLimit(10, 3600)
  @DocBody(tokenSchema)
  verify(@Ctx() ctx: RequestContext, @Body(new ZodPipe(tokenSchema)) body: z.output<typeof tokenSchema>) {
    return this.auth.verifyEmail(ctx, body.token);
  }

  @Post('resend-verification')
  @HttpCode(204)
  @RateLimit(3, 3600)
  resend(@Ctx() ctx: AuthedContext) {
    return this.auth.resendVerification(ctx);
  }

  @Get('sessions')
  async list(@Ctx() ctx: AuthedContext): Promise<SessionItem[]> {
    const rows = await this.db.system.session.findMany({
      where: { userId: ctx.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastSeenAt: 'desc' },
      take: 50,
    });
    return rows.map((s) => ({ id: s.id, userAgent: s.userAgent, ipAddress: s.ipAddress, lastSeenAt: s.lastSeenAt.toISOString(), current: s.id === ctx.sessionId }));
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async revoke(@Ctx() ctx: AuthedContext, @Param('id', ParseUUIDPipe) id: string) {
    const { count } = await this.db.system.session.updateMany({ where: { id, userId: ctx.user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!count) throw new AppError(404, 'NOT_FOUND');
    await this.audit.record(this.db.system, ctx, 'user.session_revoked', null);
  }
}
