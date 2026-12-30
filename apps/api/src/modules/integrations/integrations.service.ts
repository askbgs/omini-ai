import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { decryptSecret, encryptSecret } from '@omniai/ai';
import type { ConnectionKind, IntegrationConnection } from '@omniai/database';
import { SHARED_GOOGLE, type AdminGoogleOverview, type ConnectionItem, type connectionSchema, type GoogleService, type IntegrationsOverview, type Locale, type SharedGoogle, type WorkflowDefinition } from '@omniai/shared';
import { EmailError, randomToken, renderEmail, sendWithResend, type Env } from '@omniai/shared/server';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { AuthedContext, OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV, LOGGER, REDIS } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { Google, IntegrationError, N8n, postgres, Telegram, type GoogleApp, type PostgresLogin } from './clients.js';

const GOOGLE_SETTING = 'google';
const GOOGLE_CONTEXT = 'google:client';
const savedApp = z.object({ clientId: z.string(), ciphertext: z.string(), hint: z.string(), login: z.boolean().default(false) });
const stateSchema = z.object({ orgId: z.uuid(), userId: z.uuid(), services: z.array(z.enum(['sheets', 'drive', 'gmail'])), verifier: z.string() });
const MAX_CONNECTIONS = 30;

/** What each kind keeps encrypted. */
export interface Secrets {
  GOOGLE: { refreshToken: string }; TELEGRAM: { token: string }; RESEND: { apiKey: string; from: string }; POSTGRES: PostgresLogin;
  HTTP: { host: string; auth: 'bearer' | 'basic' | 'header'; user: string; header: string; secret: string }; N8N: { url: string; apiKey: string };
}
type Input = z.output<typeof connectionSchema>;

/** Accounts and servers outside OmniAI that a workspace connected. Keys are stored encrypted and never leave the server again. */
@Injectable()
export class IntegrationsService {
  readonly google: Google; readonly telegram: Telegram; readonly n8n: N8n;
  private readonly tokens = new Map<string, { accessToken: string; expiresAt: number }>();

  constructor(private readonly db: Database, private readonly audit: AuditService, @Inject(ENV) private readonly env: Env, @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger) {
    this.google = new Google(env.INTEGRATIONS_TEST_URL);
    this.telegram = new Telegram(env.INTEGRATIONS_TEST_URL);
    this.n8n = new N8n(env.PRIVATE_FETCH_HOSTS);
  }

  private key() { if (!this.env.AI_ENCRYPTION_KEY) throw new AppError(503, 'ENCRYPTION_NOT_CONFIGURED'); return this.env.AI_ENCRYPTION_KEY; }
  private seal(id: string, secret: object) { return encryptSecret(JSON.stringify(secret), this.key(), `integration:${id}`); }
  secret<K extends ConnectionKind>(c: IntegrationConnection & { kind: K }): Secrets[K] {
    try { return JSON.parse(decryptSecret(c.secret, this.key(), `integration:${c.id}`)) as Secrets[K]; } catch (e) { throw e instanceof AppError ? e : new IntegrationError('CONNECTION_KEY'); }
  }
  get redirectUrl() { return `${this.env.APP_URL}/api/v1/integrations/google/callback`; }

  get loginRedirectUrl() { return `${this.env.APP_URL}/api/v1/auth/google/callback`; }

  // --- The list ---

  async overview(ctx: OrgContext): Promise<IntegrationsOverview> {
    const { rows, flows, whatsapp } = await this.db.tenant(ctx.org.id, async (tx) => ({
      rows: await tx.integrationConnection.findMany({ orderBy: { createdAt: 'asc' } }),
      flows: await tx.workflow.findMany({ select: { name: true, draft: true } }),
      whatsapp: await tx.whatsappConnection.count({ where: { status: { not: 'DISCONNECTED' } } }),
    }));
    return {
      connections: rows.map((c) => this.item(c, flows.filter((f) => (f.draft as WorkflowDefinition).nodes.some((n) => n.config.connectionId === c.id)).map((f) => f.name))),
      googleReady: !!(await this.savedGoogle()), encryptionReady: !!this.env.AI_ENCRYPTION_KEY, whatsapp,
    };
  }
  private item(c: IntegrationConnection, usedBy: string[]): ConnectionItem {
    return { id: c.id, kind: c.kind, name: c.name, account: c.account, status: c.errorCode ? 'ERROR' : 'CONNECTED', errorCode: c.errorCode, services: c.services as SharedGoogle[], lastUsedAt: c.lastUsedAt?.toISOString() ?? null, createdAt: c.createdAt.toISOString(), usedBy };
  }

  /** Tried out before it is stored, so what is in the list has worked at least once. */
  async connect(ctx: OrgContext, input: Input) {
    const id = randomUUID();
    this.key();
    const { name, account, secret } = await this.probe(ctx, input).catch(asAppError);
    await this.save(ctx, ctx.org.id, { id, kind: input.kind, name, account, secret });
    return { id };
  }
  private async probe(ctx: OrgContext, i: Input): Promise<{ name: string; account: string; secret: object }> {
    switch (i.kind) {
      case 'TELEGRAM': return { ...(await this.telegram.me(i.token)), secret: { token: i.token } satisfies Secrets['TELEGRAM'] };
      case 'RESEND': {
        const secret: Secrets['RESEND'] = { apiKey: i.apiKey, from: `${i.fromName.replace(/[<>"\r\n]/g, '')} <${i.fromAddress}>` };
        // A real mail to the person who sets it up: the only proof that key and sender address work together.
        try { await sendWithResend({ ...secret, baseUrl: this.env.RESEND_BASE_URL }, ctx.user.email, renderEmail({ to: ctx.user.email, locale: ctx.user.locale as Locale, template: 'test', vars: { url: this.env.APP_URL } }), `test-${randomUUID()}`); } catch (e) { throw e instanceof EmailError ? new AppError(400, e.code) : e; }
        return { name: i.fromName, account: i.fromAddress, secret };
      }
      case 'POSTGRES': { const { kind: _, name, ...login } = i; await postgres(login, 'SELECT 1 AS ok', [], this.env.PRIVATE_FETCH_HOSTS); return { name, account: `${i.host}/${i.database}`, secret: login satisfies Secrets['POSTGRES'] }; }
      case 'HTTP': return { name: i.name, account: i.host, secret: { host: i.host, auth: i.auth, user: i.user, header: i.header, secret: i.secret } satisfies Secrets['HTTP'] };
      case 'N8N': await this.n8n.workflows(i.url, i.apiKey); return { name: 'n8n', account: new URL(i.url).host, secret: { url: i.url, apiKey: i.apiKey } satisfies Secrets['N8N'] };
    }
  }
  private async save(ctx: Omit<AuthedContext, 'org'>, orgId: string, c: { id: string; kind: ConnectionKind; name: string; account: string; secret: object; services?: string[] }) {
    await this.db.tenant(orgId, async (tx) => {
      if ((await tx.integrationConnection.count()) >= MAX_CONNECTIONS) throw new AppError(409, 'LIMIT_REACHED');
      // The same Google account again means new permissions for the old entry, so workflows keep working.
      const same = c.kind === 'GOOGLE' ? await tx.integrationConnection.findFirst({ where: { kind: 'GOOGLE', account: c.account } }) : null;
      if (same) { await tx.integrationConnection.update({ where: { id: same.id }, data: { secret: this.seal(same.id, c.secret), services: c.services, errorCode: null } }); this.tokens.delete(same.id); }
      else await tx.integrationConnection.create({ data: { id: c.id, organizationId: orgId, createdById: ctx.user.id, kind: c.kind, name: c.name.slice(0, 80), account: c.account.slice(0, 200), secret: this.seal(c.id, c.secret), services: c.services ?? [] } });
      await this.audit.record(tx, ctx, 'integration.connected', orgId, { kind: c.kind, name: c.account || c.name });
    });
  }

  async test(ctx: OrgContext, id: string) {
    const c = await this.find(ctx.org.id, id);
    await this.tryOut(c).then(() => this.used(c), async (e: unknown) => { if (e instanceof IntegrationError) await this.failed(c, e); return asAppError(e); });
  }
  private async tryOut(c: IntegrationConnection) {
    if (c.kind === 'GOOGLE') await this.google.email(await this.googleToken(c, true));
    else if (c.kind === 'TELEGRAM') await this.telegram.me(this.secret({ ...c, kind: c.kind }).token);
    else if (c.kind === 'POSTGRES') await postgres(this.secret({ ...c, kind: c.kind }), 'SELECT 1 AS ok', [], this.env.PRIVATE_FETCH_HOSTS);
    else if (c.kind === 'N8N') { const s = this.secret({ ...c, kind: c.kind }); await this.n8n.workflows(s.url, s.apiKey); }
  }

  async remove(ctx: OrgContext, id: string) {
    const c = await this.find(ctx.org.id, id);
    await this.db.tenant(ctx.org.id, async (tx) => {
      await tx.integrationConnection.delete({ where: { id } });
      await this.audit.record(tx, ctx, 'integration.removed', ctx.org.id, { kind: c.kind, name: c.account || c.name });
    });
    this.tokens.delete(id);
    // Google is told too, so the permission disappears from the account and not only from here.
    if (c.kind === 'GOOGLE' && !(await this.googleInUse(c.account))) { try { await this.google.revoke(this.secret({ ...c, kind: c.kind }).refreshToken); } catch { /* the entry is gone either way */ } }
  }

  async telegramChats(ctx: OrgContext, id: string) { const c = await this.find(ctx.org.id, id, 'TELEGRAM'); return this.telegram.chats(this.secret(c).token).catch(asAppError); }
  async n8nWorkflows(ctx: OrgContext, id: string) { const s = this.secret(await this.find(ctx.org.id, id, 'N8N')); return this.n8n.workflows(s.url, s.apiKey).catch(asAppError); }

  // --- For workflows ---

  /** Row-level security makes a connection of another workspace look as if it did not exist. */
  async find<K extends ConnectionKind = ConnectionKind>(organizationId: string, id: string, ...kinds: K[]): Promise<IntegrationConnection & { kind: K }> {
    const c = await this.db.tenant(organizationId, (tx) => tx.integrationConnection.findFirst({ where: { id, ...(kinds.length && { kind: { in: kinds } }) } }));
    if (!c) throw new AppError(404, 'CONNECTION_MISSING');
    return c as IntegrationConnection & { kind: K };
  }
  async googleToken(c: IntegrationConnection, fresh = false): Promise<string> {
    const known = this.tokens.get(c.id);
    if (known && !fresh && known.expiresAt > Date.now() + 60_000) return known.accessToken;
    const app = await this.googleApp();
    const t = await this.google.refresh(app, this.secret({ ...c, kind: 'GOOGLE' }).refreshToken);
    this.tokens.set(c.id, t);
    return t.accessToken;
  }
  async used(c: IntegrationConnection) { await this.db.system.integrationConnection.updateMany({ where: { id: c.id }, data: { lastUsedAt: new Date(), errorCode: null } }); }
  /** A key that stopped working concerns everyone who looks after the connections, once. */
  async failed(c: IntegrationConnection, e: IntegrationError) {
    if (e.code !== 'CONNECTION_KEY') return;
    this.tokens.delete(c.id);
    const { count } = await this.db.system.integrationConnection.updateMany({ where: { id: c.id, errorCode: null }, data: { errorCode: e.code } });
    if (!count) return;
    const members = await this.db.system.organizationMember.findMany({ where: { organizationId: c.organizationId, role: { permissions: { some: { permissionKey: 'integrations.manage' } } } }, select: { userId: true }, take: 100 });
    await this.db.system.notification.createMany({ data: members.map(({ userId }) => ({ userId, type: 'integration.failed', params: { name: c.account || c.name } })) });
  }

  // --- Google ---

  /** Google ends all permissions of an account at once, so one entry must not take the others with it: people connect the same account for their own calendar or mail, too. */
  async googleInUse(account: string) {
    const [shared, personal] = await Promise.all([this.db.system.integrationConnection.count({ where: { kind: 'GOOGLE', account } }), this.db.system.personalConnection.count({ where: { kind: 'GOOGLE', account } })]);
    return shared + personal > 0;
  }

  private async savedGoogle() { const row = await this.db.system.systemSetting.findUnique({ where: { key: GOOGLE_SETTING } }); return row ? savedApp.parse(row.value) : null; }
  async googleApp(): Promise<GoogleApp> {
    const s = await this.savedGoogle();
    if (!s) throw new IntegrationError('GOOGLE_NOT_READY');
    return { clientId: s.clientId, clientSecret: decryptSecret(s.ciphertext, this.key(), GOOGLE_CONTEXT) };
  }
  /** Its own switch: the second address has to be entered at Google first, or people would end on an error page there. */
  async googleLoginApp(): Promise<GoogleApp> { if (!(await this.savedGoogle())?.login) throw new IntegrationError('GOOGLE_NOT_READY'); return this.googleApp(); }
  async setGoogleLogin(ctx: AuthedContext, on: boolean) {
    const s = await this.savedGoogle();
    if (!s) throw new AppError(409, 'GOOGLE_NOT_READY');
    await this.db.system.$transaction(async (tx) => {
      await tx.systemSetting.update({ where: { key: GOOGLE_SETTING }, data: { value: { ...s, login: on } } });
      await this.audit.record(tx, ctx, on ? 'admin.google_login_on' : 'admin.google_login_off', null);
    });
  }
  async googleStart(ctx: OrgContext, services: GoogleService[]) {
    const app = await this.googleApp().catch(asAppError);
    const state = randomToken(), verifier = randomToken();
    await this.redis.set(`oauth:google:${state}`, JSON.stringify({ orgId: ctx.org.id, userId: ctx.user.id, services, verifier }), 'EX', 900);
    return { url: this.google.consentUrl(app, { redirect: this.redirectUrl, state, services, challenge: createHash('sha256').update(verifier).digest('base64url') }) };
  }
  /** Google sends the browser back here. Only the person who started it, once, and only while still allowed to. Returns where to go next. */
  async googleFinish(ctx: AuthedContext, query: Record<string, unknown>): Promise<string> {
    const back = (problem?: string) => `${this.env.APP_URL}/integrations?${problem ? `problem=${problem}` : 'connected=google'}`;
    const raw = typeof query.state === 'string' && /^[\w-]{20,100}$/.test(query.state) ? await this.redis.getdel(`oauth:google:${query.state}`) : null;
    const state = raw ? stateSchema.parse(JSON.parse(raw)) : null;
    if (!state || state.userId !== ctx.user.id) return back('TOKEN_INVALID');
    if (typeof query.code !== 'string') return back(query.error === 'access_denied' ? undefined : 'CONNECTION_REFUSED').replace('connected=google', 'cancelled=1');
    if (!(await this.db.system.organizationMember.count({ where: { organizationId: state.orgId, userId: ctx.user.id, organization: { deletedAt: null }, role: { permissions: { some: { permissionKey: 'integrations.manage' } } } } }))) return back('FORBIDDEN');
    try {
      const t = await this.google.exchange(await this.googleApp(), query.code, this.redirectUrl, state.verifier);
      const services = t.services.filter((s) => (SHARED_GOOGLE as readonly string[]).includes(s));
      if (!services.length) return back('CONNECTION_PERMISSION');
      await this.save(ctx, state.orgId, { id: randomUUID(), kind: 'GOOGLE', name: 'Google', account: await this.google.email(t.accessToken), secret: { refreshToken: t.refreshToken } satisfies Secrets['GOOGLE'], services });
      return back();
    } catch (error) {
      this.logger.warn({ requestId: ctx.requestId, err: (error as Error).message }, 'Google connection failed');
      return back(error instanceof IntegrationError || error instanceof AppError ? error.code : 'INTERNAL');
    }
  }

  async adminGoogle(): Promise<AdminGoogleOverview> { const s = await this.savedGoogle(); return { login: s?.login ?? false, loginRedirectUrl: this.loginRedirectUrl, clientId: s?.clientId ?? null, hint: s?.hint ?? null, redirectUrl: this.redirectUrl, encryptionReady: !!this.env.AI_ENCRYPTION_KEY }; }
  async saveGoogle(ctx: AuthedContext, input: { clientId: string; clientSecret: string }) {
    const value = { clientId: input.clientId, ciphertext: encryptSecret(input.clientSecret, this.key(), GOOGLE_CONTEXT), hint: `…${input.clientSecret.slice(-4)}`, login: (await this.savedGoogle())?.login ?? false };
    await this.db.system.$transaction(async (tx) => {
      await tx.systemSetting.upsert({ where: { key: GOOGLE_SETTING }, create: { key: GOOGLE_SETTING, value }, update: { value } });
      await this.audit.record(tx, ctx, 'admin.google_saved', null, { clientId: input.clientId, hint: value.hint });
    });
    this.tokens.clear();
  }
  async removeGoogle(ctx: AuthedContext) {
    await this.db.system.$transaction(async (tx) => { await tx.systemSetting.deleteMany({ where: { key: GOOGLE_SETTING } }); await this.audit.record(tx, ctx, 'admin.google_removed', null); });
    this.tokens.clear();
  }
}

/** For requests of a person: what the other side said travels along as a detail. */
export function asAppError(e: unknown): never {
  if (e instanceof IntegrationError) throw new AppError(e.code === 'CONNECTION_UNREACHABLE' || e.code === 'GOOGLE_NOT_READY' || e.code === 'MICROSOFT_NOT_READY' ? 503 : 400, e.code, e.detail ? [{ field: 'said', message: e.detail.slice(0, 500) }] : undefined);
  throw e;
}
