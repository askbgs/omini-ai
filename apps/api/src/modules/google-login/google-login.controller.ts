import { createHash } from 'node:crypto';
import { Controller, Get, Inject, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { LOCALES, type ErrorCode, type Locale } from '@omniai/shared';
import { randomToken, sha256, type Env } from '@omniai/shared/server';
import type { Request, Response } from 'express';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { z } from 'zod';
import { Ctx, Public, RateLimit, type RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { ENV, LOGGER, REDIS } from '../../common/infra.module.js';
import { AuthService } from '../auth/auth.service.js';
import { SessionService } from '../auth/session.service.js';
import { IntegrationError } from '../integrations/clients.js';
import { IntegrationsService } from '../integrations/integrations.service.js';

const COOKIE = 'omniai_google', PATH = '/api/v1/auth/google', MINUTES = 10;
const stateSchema = z.object({ next: z.string(), verifier: z.string(), nonce: z.string(), locale: z.enum(LOCALES) });
/** Only a path of this site. The browser reads a backslash like a slash. */
const inside = (next: unknown) => (typeof next === 'string' && next.length <= 1000 && /^\/(?![/\\])[^\\\r\n\t]*$/.test(next) ? next : '/');

/** Both steps are visited by the browser itself, so problems lead back to the login page instead of an error in code. */
@ApiTags('auth')
@Public()
@Controller('auth/google')
export class GoogleLoginController {
  private readonly secure: boolean;
  constructor(private readonly auth: AuthService, private readonly sessions: SessionService, private readonly integrations: IntegrationsService, @Inject(ENV) private readonly env: Env, @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger) { this.secure = env.NODE_ENV === 'production'; }

  private back(problem: string, next: string) { return `${this.env.APP_URL}/login?problem=${problem}${next === '/' ? '' : `&next=${encodeURIComponent(next)}`}`; }

  @Get('start') @RateLimit(20, 600)
  async start(@Ctx() ctx: RequestContext, @Query('next') wanted: unknown, @Query('locale') locale: unknown, @Res() res: Response) {
    const next = inside(wanted);
    try {
      const app = await this.integrations.googleLoginApp();
      const state = randomToken(), verifier = randomToken(), nonce = randomToken();
      await this.redis.set(`login:google:${sha256(state)}`, JSON.stringify({ next, verifier, nonce, locale: LOCALES.includes(locale as Locale) ? locale : 'en' }), 'EX', MINUTES * 60);
      // Bound to this browser. Otherwise somebody could send a person a link that logs them in to a stranger's account.
      res.cookie(COOKIE, state, { httpOnly: true, secure: this.secure, sameSite: 'lax', path: PATH, maxAge: MINUTES * 60_000 });
      res.redirect(302, this.integrations.google.loginUrl(app, { redirect: this.integrations.loginRedirectUrl, state, nonce, challenge: createHash('sha256').update(verifier).digest('base64url') }));
    } catch (e) { this.logger.warn({ requestId: ctx.requestId, err: (e as Error).message }, 'Google login could not begin'); res.redirect(302, this.back('GOOGLE_NOT_READY', next)); }
  }

  @Get('callback') @RateLimit(20, 600)
  async callback(@Ctx() ctx: RequestContext, @Query() q: Record<string, unknown>, @Req() req: Request, @Res() res: Response) {
    const mine = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{20,100})(?:;|$)`).exec(req.headers.cookie ?? '')?.[1];
    res.clearCookie(COOKIE, { httpOnly: true, secure: this.secure, sameSite: 'lax', path: PATH });
    const raw = mine && q.state === mine ? await this.redis.getdel(`login:google:${sha256(mine)}`).catch(() => null) : null;
    if (!raw) return res.redirect(302, this.back('GOOGLE_LOGIN', '/'));
    const s = stateSchema.parse(JSON.parse(raw)), next = inside(s.next);
    if (typeof q.code !== 'string') return res.redirect(302, q.error === 'access_denied' ? `${this.env.APP_URL}/login${next === '/' ? '' : `?next=${encodeURIComponent(next)}`}` : this.back('GOOGLE_LOGIN', next));
    try {
      const person = await this.integrations.google.login(await this.integrations.googleLoginApp(), q.code, this.integrations.loginRedirectUrl, s.verifier, s.nonce);
      const r = await this.auth.withGoogle(ctx, person, s.locale);
      // The ticket is worth nothing without the code, and what stands after # is sent to no server.
      if ('ticket' in r) return res.redirect(302, `${this.env.APP_URL}/login${next === '/' ? '' : `?next=${encodeURIComponent(next)}`}#code=${r.ticket}`);
      this.sessions.setCookie(res, r.session);
      res.cookie('locale', r.locale, { secure: this.secure, sameSite: 'lax', path: '/', maxAge: 31_536_000_000 });
      res.redirect(302, `${this.env.APP_URL}${next}`);
    } catch (e) {
      const code: ErrorCode = e instanceof AppError ? e.code : 'GOOGLE_LOGIN';
      this.logger[e instanceof AppError || e instanceof IntegrationError ? 'warn' : 'error']({ requestId: ctx.requestId, err: e }, 'Google login failed');
      res.redirect(302, this.back(code, next));
    }
  }
}
