import { Inject, Injectable } from '@nestjs/common';
import type { Tx, User } from '@omniai/database';
import { randomToken, sha256, type Env } from '@omniai/shared/server';
import type { Response } from 'express';
import type { RequestContext } from '../../common/context.js';
import { Database, ENV } from '../../common/infra.module.js';

export const SESSION_COOKIE = process.env.NODE_ENV === 'production' ? '__Host-omniai_session' : 'omniai_session';

const DAY = 86_400_000;
const LIFETIME = 30 * DAY;
const ROTATE_AFTER = DAY;
/** Parallel requests may still carry the old token for a moment after rotation. */
const ROTATION_GRACE = 60_000;
const TOUCH_EVERY = 5 * 60_000;

/** Opaque tokens stored as hashes and checked on each request, so revoking one takes effect at once. */
@Injectable()
export class SessionService {
  private readonly secure: boolean;
  constructor(private readonly db: Database, @Inject(ENV) env: Env) {
    this.secure = env.NODE_ENV === 'production';
  }

  async create(tx: Tx, userId: string, ctx: RequestContext): Promise<string> {
    const token = randomToken();
    await tx.session.create({
      data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + LIFETIME), userAgent: ctx.userAgent, ipAddress: ctx.ip },
    });
    return token;
  }

  async resolve(token: string): Promise<{ id: string; user: User; shouldRefresh: boolean } | null> {
    const hash = sha256(token);
    const now = Date.now();
    const session = await this.db.system.session.findFirst({
      where: { OR: [{ tokenHash: hash }, { previousTokenHash: hash }] },
      include: { user: true },
    });
    if (!session || session.revokedAt || session.expiresAt.getTime() <= now) return null;
    if (session.tokenHash !== hash && now - session.rotatedAt.getTime() > ROTATION_GRACE) {
      // A retired token came back: someone copied it. End the session for both holders.
      await this.db.system.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      return null;
    }
    if (now - session.lastSeenAt.getTime() > TOUCH_EVERY) {
      await this.db.system.session.updateMany({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
    }
    return { id: session.id, user: session.user, shouldRefresh: now - session.rotatedAt.getTime() > ROTATE_AFTER };
  }

  /** Returns null when a parallel request already rotated this token. */
  async rotate(sessionId: string, currentToken: string): Promise<string | null> {
    const token = randomToken();
    const { count } = await this.db.system.session.updateMany({
      where: { id: sessionId, tokenHash: sha256(currentToken), revokedAt: null },
      data: { tokenHash: sha256(token), previousTokenHash: sha256(currentToken), rotatedAt: new Date(), expiresAt: new Date(Date.now() + LIFETIME) },
    });
    return count ? token : null;
  }

  async revokeAll(tx: Tx, userId: string, exceptId?: string) {
    await tx.session.updateMany({ where: { userId, revokedAt: null, ...(exceptId && { id: { not: exceptId } }) }, data: { revokedAt: new Date() } });
  }

  setCookie(res: Response, token: string) {
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, secure: this.secure, sameSite: 'lax', path: '/', maxAge: LIFETIME });
  }

  clearCookie(res: Response) {
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: this.secure, sameSite: 'lax', path: '/' });
  }
}
