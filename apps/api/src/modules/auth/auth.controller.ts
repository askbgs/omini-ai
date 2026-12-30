import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  changePasswordSchema, forgotPasswordSchema, loginCodeSchema, loginSchema, twoStepConfirmSchema, twoStepEnableSchema, twoStepSetupSchema, type AuditItem, registerSchema, resetPasswordSchema, emailCodeSchema, sendCodeSchema, setPasswordSchema, type SessionItem,
} from '@omniai/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { Ctx, Public, RateLimit, Unconfirmed, type AuthedContext, type RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { Database } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthService } from './auth.service.js';
import { TwoStepService } from './two-step.service.js';
import { SESSION_COOKIE, SessionService } from './session.service.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly db: Database,
    private readonly audit: AuditService,
    private readonly twoStep: TwoStepService,
  ) {}

  @Post('register')
  @HttpCode(204)
  @Public()
  @RateLimit(5, 3600)
  @DocBody(registerSchema)
  async register(@Ctx() ctx: RequestContext, @Body(new ZodPipe(registerSchema)) body: z.output<typeof registerSchema>, @Res({ passthrough: true }) res: Response) {
    this.sessions.setCookie(res, await this.auth.register(ctx, body));
  }

  /** 204 when logged in. With two-step login: 200 and a ticket, which goes to `login/code` together with a code. */
  @Post('login')
  @Public()
  @RateLimit(8, 900)
  @DocBody(loginSchema)
  async login(@Ctx() ctx: RequestContext, @Body(new ZodPipe(loginSchema)) body: z.output<typeof loginSchema>, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(ctx, body.email, body.password);
    if ('ticket' in result) { res.status(200); return result; }
    this.sessions.setCookie(res, result.session);
    res.status(204);
  }

  @Post('login/code')
  @HttpCode(204)
  @Public()
  @RateLimit(10, 900)
  @DocBody(loginCodeSchema)
  async loginCode(@Ctx() ctx: RequestContext, @Body(new ZodPipe(loginCodeSchema)) body: z.output<typeof loginCodeSchema>, @Res({ passthrough: true }) res: Response) {
    this.sessions.setCookie(res, await this.auth.enter(ctx, await this.twoStep.finish(ctx, body.ticket, body.code)));
  }

  // --- Two-step login ---

  @Get('two-step') twoStepState(@Ctx() ctx: AuthedContext) { return this.twoStep.state(ctx); }
  @Post('two-step/setup') @HttpCode(200) @RateLimit(10, 900) @DocBody(twoStepSetupSchema)
  async twoStepSetup(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(twoStepSetupSchema)) { password }: z.output<typeof twoStepSetupSchema>) { await this.auth.assertPassword(ctx, password); return this.twoStep.begin(ctx); }
  /** Answers with ten recovery codes, shown this once. */
  @Post('two-step/enable') @HttpCode(200) @DocBody(twoStepEnableSchema)
  twoStepEnable(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(twoStepEnableSchema)) { code }: z.output<typeof twoStepEnableSchema>) { return this.twoStep.enable(ctx, code); }
  @Post('two-step/codes') @HttpCode(200) @RateLimit(10, 900) @DocBody(twoStepConfirmSchema)
  async twoStepCodes(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(twoStepConfirmSchema)) b: z.output<typeof twoStepConfirmSchema>) { await this.auth.assertPassword(ctx, b.password); return this.twoStep.renewCodes(ctx, b.code); }
  @Post('two-step/disable') @HttpCode(204) @RateLimit(10, 900) @DocBody(twoStepConfirmSchema)
  async twoStepDisable(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(twoStepConfirmSchema)) b: z.output<typeof twoStepConfirmSchema>) { await this.auth.assertPassword(ctx, b.password); await this.twoStep.disable(ctx, b.code); }

  /** The person's own security events: logins, failed tries, changes. */
  @Get('activity')
  async activity(@Ctx() ctx: AuthedContext): Promise<AuditItem[]> {
    const rows = await this.db.system.auditLog.findMany({ where: { actorId: ctx.user.id, action: { startsWith: 'user.' } }, orderBy: { createdAt: 'desc' }, take: 20 });
    return rows.map((r) => ({ id: r.id, action: r.action, actorName: r.actorName, metadata: r.metadata as Record<string, string>, ip: r.ipAddress, at: r.createdAt.toISOString(), workspace: null }));
  }

  @Post('logout')
  @Unconfirmed()
  @HttpCode(204)
  async logout(@Ctx() ctx: AuthedContext, @Res({ passthrough: true }) res: Response) {
    await this.db.system.session.updateMany({ where: { id: ctx.sessionId }, data: { revokedAt: new Date() } });
    this.sessions.clearCookie(res);
  }

  /** Swaps the session token for a new one and extends the session. */
  @Post('refresh')
  @Unconfirmed()
  @HttpCode(204)
  async refresh(@Ctx() ctx: AuthedContext, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = await this.sessions.rotate(ctx.sessionId, String(req.cookies[SESSION_COOKIE]));
    if (token) this.sessions.setCookie(res, token);
  }

  @Get('me')
  @Unconfirmed()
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

  @Post('set-password')
  @HttpCode(204)
  @RateLimit(10, 900)
  @DocBody(setPasswordSchema)
  setPassword(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(setPasswordSchema)) { newPassword }: z.output<typeof setPasswordSchema>) { return this.auth.setPassword(ctx, newPassword); }

  @Post('change-password')
  @HttpCode(204)
  @RateLimit(5, 900)
  @DocBody(changePasswordSchema)
  change(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(changePasswordSchema)) body: z.output<typeof changePasswordSchema>) {
    return this.auth.changePassword(ctx, body.currentPassword, body.newPassword);
  }

  // --- Confirming the address ---

  @Post('verify-email')
  @HttpCode(204)
  @Unconfirmed()
  @RateLimit(20, 900)
  @DocBody(emailCodeSchema)
  verify(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(emailCodeSchema)) { code }: z.output<typeof emailCodeSchema>) {
    return this.auth.confirmEmail(ctx, code);
  }

  /** Answers how many seconds to wait for the next one. */
  @Post('send-code')
  @HttpCode(200)
  @Unconfirmed()
  @RateLimit(30, 900)
  @DocBody(sendCodeSchema)
  sendCode(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(sendCodeSchema)) { again }: z.output<typeof sendCodeSchema>) {
    return this.auth.sendCode(ctx, again);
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
