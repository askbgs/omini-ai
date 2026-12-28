import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { decryptSecret, encryptSecret } from '@omniai/ai';
import type { PersonalConnection } from '@omniai/database';
import {
  ACCOUNT_PURPOSES, addDays, fromWall, type AccountKind, type AccountPurpose, type AdminMicrosoftOverview, type CalendarEvent, type CalendarEvents, type ErrorCode, type EventInput, type PersonalAccountItem, type PersonalAccounts,
} from '@omniai/shared';
import { randomToken, safeFetch, type Env } from '@omniai/shared/server';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { AuthedContext, OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV, LOGGER, REDIS } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { fromFetch, IntegrationError } from './clients.js';
import { asAppError, IntegrationsService } from './integrations.service.js';
import { eventsInFile, gmail, googleCalendar, Microsoft, type CalendarAdapter, type FoundEvent, type MailAdapter, type MicrosoftApp } from './personal-clients.js';

const MICROSOFT_SETTING = 'microsoft';
const MICROSOFT_CONTEXT = 'microsoft:client';
const MAX_ACCOUNTS = 10;
const savedApp = z.object({ clientId: z.string(), ciphertext: z.string(), hint: z.string() });
const stateSchema = z.object({ orgId: z.uuid(), userId: z.uuid(), kind: z.enum(['GOOGLE', 'MICROSOFT']), purpose: z.enum(ACCOUNT_PURPOSES), verifier: z.string() });
const NEEDS = { CALENDAR: ['calendar'], EMAIL: ['gmail', 'gmail_read'] } as const;
type Owner = { orgId: string; userId: string };
export const ownerOf = (ctx: OrgContext): Owner => ({ orgId: ctx.org.id, userId: ctx.user.id });

/**
 * Calendars and mailboxes that belong to one person. Nobody else in the workspace can see or use them, administrators included.
 * Each purpose is connected on its own, so a calendar never comes with the mail.
 */
@Injectable()
export class AccountsService {
  private readonly microsoft: Microsoft;
  private readonly tokens = new Map<string, { accessToken: string; expiresAt: number }>();

  constructor(
    private readonly db: Database, private readonly integrations: IntegrationsService, private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env, @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger,
  ) { this.microsoft = new Microsoft(env.INTEGRATIONS_TEST_URL); }

  private key() { if (!this.env.AI_ENCRYPTION_KEY) throw new AppError(503, 'ENCRYPTION_NOT_CONFIGURED'); return this.env.AI_ENCRYPTION_KEY; }
  private seal(id: string, secret: object) { return encryptSecret(JSON.stringify(secret), this.key(), `personal:${id}`); }
  private open<T>(c: PersonalConnection): T { try { return JSON.parse(decryptSecret(c.secret, this.key(), `personal:${c.id}`)) as T; } catch (e) { throw e instanceof AppError ? e : new IntegrationError('CONNECTION_KEY'); } }
  private get microsoftRedirect() { return `${this.env.APP_URL}/api/v1/integrations/microsoft/callback`; }

  // --- The list ---

  async overview(ctx: OrgContext): Promise<PersonalAccounts> {
    const [rows, google, microsoft] = await Promise.all([this.rows(ownerOf(ctx)), this.integrations.adminGoogle(), this.savedMicrosoft()]);
    return { accounts: rows.map(item), googleReady: !!google.clientId, microsoftReady: !!microsoft, encryptionReady: !!this.env.AI_ENCRYPTION_KEY };
  }
  rows({ orgId, userId }: Owner, purpose?: AccountPurpose) {
    return this.db.tenant(orgId, (tx) => tx.personalConnection.findMany({ where: { userId, ...(purpose && { purpose }) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }));
  }
  /** Of this person, or it does not exist. */
  private async find({ orgId, userId }: Owner, id: string, purpose?: AccountPurpose) {
    const c = await this.db.tenant(orgId, (tx) => tx.personalConnection.findFirst({ where: { id, userId, ...(purpose && { purpose }) } }));
    if (!c) throw new AppError(404, 'CONNECTION_MISSING');
    return c;
  }

  async remove(ctx: OrgContext, id: string) {
    const c = await this.find(ownerOf(ctx), id);
    const secret = c.kind === 'GOOGLE' ? (() => { try { return this.open<{ refreshToken: string }>(c).refreshToken; } catch { return null; } })() : null;
    await this.db.tenant(ctx.org.id, async (tx) => {
      await tx.personalConnection.delete({ where: { id } });
      await this.audit.record(tx, ctx, 'assistant.account_removed', ctx.org.id, { purpose: c.purpose });
    });
    this.tokens.delete(id);
    // Google withdraws everything OmniAI may do with an account at once, so only when nothing else here still uses it.
    if (secret && !(await this.integrations.googleInUse(c.account))) await this.integrations.google.revoke(secret);
  }

  async addLink(ctx: OrgContext, input: { name: string; url: string }) {
    const id = randomUUID(), secret = { url: input.url };
    const sealed = this.seal(id, secret);
    // Read once, so what is in the list has worked.
    await this.readLink(input.url, new Date(), new Date(Date.now() + 86_400_000), 'UTC').catch(asAppError);
    await this.save(ctx, ctx.org.id, { id, purpose: 'CALENDAR', kind: 'ICS', name: input.name, account: `${new URL(input.url).host} ${createHash('sha256').update(input.url).digest('hex').slice(0, 6)}`, sealed: () => sealed });
    return { id };
  }
  private async save(ctx: AuthedContext, orgId: string, c: { id: string; purpose: AccountPurpose; kind: AccountKind; name: string; account: string; sealed: (id: string) => string }) {
    await this.db.tenant(orgId, async (tx) => {
      const same = await tx.personalConnection.findFirst({ where: { userId: ctx.user.id, purpose: c.purpose, kind: c.kind, account: c.account } });
      if (same && c.kind === 'ICS') throw new AppError(409, 'ACCOUNT_EXISTS');
      if (same) { await tx.personalConnection.update({ where: { id: same.id }, data: { secret: c.sealed(same.id), errorCode: null } }); this.tokens.delete(same.id); }
      else {
        if ((await tx.personalConnection.count({ where: { userId: ctx.user.id } })) >= MAX_ACCOUNTS) throw new AppError(409, 'LIMIT_REACHED');
        await tx.personalConnection.create({ data: { id: c.id, organizationId: orgId, userId: ctx.user.id, purpose: c.purpose, kind: c.kind, name: c.name.slice(0, 80), account: c.account.slice(0, 200), secret: c.sealed(c.id) } });
      }
      await this.audit.record(tx, ctx, 'assistant.account_connected', orgId, { purpose: c.purpose });
    });
  }

  // --- Signing in at Google and Microsoft ---

  async start(ctx: OrgContext, { kind, purpose }: { kind: 'GOOGLE' | 'MICROSOFT'; purpose: AccountPurpose }) {
    const state = randomToken(), verifier = randomToken(), challenge = createHash('sha256').update(verifier).digest('base64url');
    let url: string;
    if (kind === 'GOOGLE') url = this.integrations.google.consentUrl(await this.integrations.googleApp().catch(asAppError), { redirect: this.integrations.redirectUrl, state, services: [...NEEDS[purpose]], challenge });
    else url = this.microsoft.consentUrl(await this.microsoftApp().catch(asAppError), { redirect: this.microsoftRedirect, state, purpose, challenge });
    await this.redis.set(`oauth:personal:${state}`, JSON.stringify({ ...ownerOf(ctx), kind, purpose, verifier }), 'EX', 900);
    return { url };
  }
  /** Only for the person who started it, once, and only while still allowed to. Null when this sign-in was not started here. */
  async finish(ctx: AuthedContext, kind: 'GOOGLE' | 'MICROSOFT', query: Record<string, unknown>): Promise<string | null> {
    const back = (q: string) => `${this.env.APP_URL}/assistant/settings?${q}`;
    const raw = typeof query.state === 'string' && /^[\w-]{20,100}$/.test(query.state) ? await this.redis.getdel(`oauth:personal:${query.state}`) : null;
    if (!raw) return kind === 'GOOGLE' ? null : back('problem=TOKEN_INVALID');
    const state = stateSchema.parse(JSON.parse(raw));
    if (state.userId !== ctx.user.id || state.kind !== kind) return back('problem=TOKEN_INVALID');
    if (typeof query.code !== 'string') return back(query.error === 'access_denied' || query.error === 'consent_required' ? 'cancelled=1' : 'problem=CONNECTION_REFUSED');
    if (!(await this.db.system.organizationMember.count({ where: { organizationId: state.orgId, userId: ctx.user.id, organization: { deletedAt: null }, role: { permissions: { some: { permissionKey: 'assistant.use' } } } } }))) return back('problem=FORBIDDEN');
    try {
      let refreshToken: string, account: string;
      if (kind === 'GOOGLE') {
        const t = await this.integrations.google.exchange(await this.integrations.googleApp(), query.code, this.integrations.redirectUrl, state.verifier);
        if (NEEDS[state.purpose].some((s) => !t.services.includes(s))) return back('problem=CONNECTION_PERMISSION');
        [refreshToken, account] = [t.refreshToken, await this.integrations.google.email(t.accessToken)];
      } else {
        const t = await this.microsoft.exchange(await this.microsoftApp(), state.purpose, query.code, this.microsoftRedirect, state.verifier);
        [refreshToken, account] = [t.refreshToken, await this.microsoft.email(t.accessToken)];
      }
      await this.save(ctx, state.orgId, { id: randomUUID(), purpose: state.purpose, kind, name: kind === 'GOOGLE' ? (state.purpose === 'EMAIL' ? 'Gmail' : 'Google Calendar') : 'Outlook', account, sealed: (id) => this.seal(id, { refreshToken }) });
      return back(`connected=${state.purpose.toLowerCase()}`);
    } catch (error) {
      this.logger.warn({ requestId: ctx.requestId, kind, err: (error as Error).message }, 'personal account not connected');
      return back(`problem=${error instanceof IntegrationError || error instanceof AppError ? error.code : 'INTERNAL'}`);
    }
  }
  private async token(c: PersonalConnection): Promise<string> {
    const known = this.tokens.get(c.id);
    if (known && known.expiresAt > Date.now() + 60_000) return known.accessToken;
    const { refreshToken } = this.open<{ refreshToken: string }>(c);
    let t: { accessToken: string; expiresAt: number };
    if (c.kind === 'GOOGLE') t = await this.integrations.google.refresh(await this.integrations.googleApp(), refreshToken);
    else {
      const fresh = await this.microsoft.refresh(await this.microsoftApp(), c.purpose, refreshToken);
      // Microsoft hands out a new key each time, and the old one runs out.
      if (fresh.refreshToken) await this.db.tenant(c.organizationId, (tx) => tx.personalConnection.updateMany({ where: { id: c.id }, data: { secret: this.seal(c.id, { refreshToken: fresh.refreshToken }) } }));
      t = fresh;
    }
    this.tokens.set(c.id, { accessToken: t.accessToken, expiresAt: t.expiresAt });
    return t.accessToken;
  }

  // --- Using them ---

  private async adapter(c: PersonalConnection, timezone: string): Promise<CalendarAdapter> {
    if (c.kind === 'ICS') { const { url } = this.open<{ url: string }>(c); return { list: (from, to) => this.readLink(url, from, to, timezone) }; }
    const token = await this.token(c);
    return c.kind === 'GOOGLE' ? googleCalendar(token, this.env.INTEGRATIONS_TEST_URL) : this.microsoft.calendar(token);
  }
  private async readLink(url: string, from: Date, to: Date, timezone: string): Promise<FoundEvent[]> {
    const file = await safeFetch(url, { maxBytes: 5_000_000, privateHosts: this.env.PRIVATE_FETCH_HOSTS, headers: { accept: 'text/calendar, text/plain;q=0.5' } }).catch(fromFetch);
    if (file.status >= 400) throw new IntegrationError([401, 403, 404, 410].includes(file.status) ? 'CALENDAR_UNREADABLE' : 'CONNECTION_UNREACHABLE');
    return eventsInFile(file.body.toString('utf8'), from, to, timezone);
  }
  /** Remembers whether a key still works, and tells its owner once when it stops. */
  private async watched<T>(c: PersonalConnection, work: () => Promise<T>): Promise<T> {
    try {
      const result = await work();
      if (c.errorCode) await this.db.tenant(c.organizationId, (tx) => tx.personalConnection.updateMany({ where: { id: c.id }, data: { errorCode: null } }));
      return result;
    } catch (error) {
      if (error instanceof IntegrationError && error.code === 'CONNECTION_KEY') {
        this.tokens.delete(c.id);
        const { count } = await this.db.tenant(c.organizationId, (tx) => tx.personalConnection.updateMany({ where: { id: c.id, errorCode: null }, data: { errorCode: error.code } }));
        if (count) await this.db.system.notification.create({ data: { userId: c.userId, type: 'assistant.account', params: { name: c.account || c.name, href: '/assistant/settings' } } });
      }
      throw error;
    }
  }

  /** All calendars together, in order. One that does not answer never hides the others. */
  async events(owner: Owner, from: string, days: number, timezone: string): Promise<CalendarEvents> {
    const [start, end] = [fromWall(from, timezone), fromWall(addDays(from, days), timezone)], problems: CalendarEvents['problems'] = [];
    const lists = await Promise.all((await this.rows(owner, 'CALENDAR')).map(async (c): Promise<CalendarEvent[]> => {
      try {
        const found = await this.watched(c, async () => (await this.adapter(c, timezone)).list(start, end));
        return found.map((e) => ({ ...e, connectionId: c.id, calendar: c.kind === 'ICS' ? c.name : c.account, canWrite: c.kind !== 'ICS' }));
      } catch (error) {
        if (!(error instanceof IntegrationError || error instanceof AppError)) this.logger.error({ err: (error as Error).message }, 'calendar could not be read');
        problems.push({ name: c.kind === 'ICS' ? c.name : c.account, errorCode: error instanceof IntegrationError || error instanceof AppError ? (error.code as ErrorCode) : 'INTERNAL' });
        return [];
      }
    }));
    const when = (e: CalendarEvent) => (e.allDay ? fromWall(e.starts, timezone).toISOString() : e.starts);
    return { events: lists.flat().sort((a, b) => when(a).localeCompare(when(b)) || Number(b.allDay) - Number(a.allDay)), problems };
  }
  private async writable<K extends 'create' | 'change' | 'remove'>(owner: Owner, id: string, timezone: string, does: K, work: (f: NonNullable<CalendarAdapter[K]>) => Promise<unknown>) {
    const c = await this.find(owner, id, 'CALENDAR');
    return this.watched(c, async () => { const f = (await this.adapter(c, timezone))[does]; if (!f) throw new AppError(409, 'CONNECTION_PERMISSION'); return work(f as NonNullable<CalendarAdapter[K]>); });
  }
  async createEvent(ctx: OrgContext, { connectionId, ...e }: EventInput, timezone: string) { const id = await this.writable(ownerOf(ctx), connectionId, timezone, 'create', (f) => f(e, timezone)); await this.changed(ctx); return id as string; }
  async changeEvent(ctx: OrgContext, id: string, { connectionId, ...e }: EventInput, timezone: string) { await this.writable(ownerOf(ctx), connectionId, timezone, 'change', (f) => f(id, e, timezone)); await this.changed(ctx); }
  async removeEvent(ctx: OrgContext, id: string, connectionId: string) { await this.writable(ownerOf(ctx), connectionId, 'UTC', 'remove', (f) => f(id)); await this.changed(ctx); }
  /** Administrators read the activity list, so it only says that something was changed. */
  private changed(ctx: OrgContext) { return this.db.tenant(ctx.org.id, (tx) => this.audit.record(tx, ctx, 'assistant.event_changed', ctx.org.id)); }

  async mail<T>(owner: Owner, id: string, work: (m: MailAdapter) => Promise<T>): Promise<T> {
    const c = await this.find(owner, id, 'EMAIL');
    return this.watched(c, async () => { const token = await this.token(c); return work(c.kind === 'GOOGLE' ? gmail(this.integrations.google, token, this.env.INTEGRATIONS_TEST_URL) : this.microsoft.mail(token)); });
  }

  // --- The platform's Microsoft app ---

  private async savedMicrosoft() { const row = await this.db.system.systemSetting.findUnique({ where: { key: MICROSOFT_SETTING } }); return row ? savedApp.parse(row.value) : null; }
  private async microsoftApp(): Promise<MicrosoftApp> {
    const s = await this.savedMicrosoft();
    if (!s) throw new IntegrationError('MICROSOFT_NOT_READY');
    return { clientId: s.clientId, clientSecret: decryptSecret(s.ciphertext, this.key(), MICROSOFT_CONTEXT) };
  }
  async adminMicrosoft(): Promise<AdminMicrosoftOverview> { const s = await this.savedMicrosoft(); return { clientId: s?.clientId ?? null, hint: s?.hint ?? null, redirectUrl: this.microsoftRedirect, encryptionReady: !!this.env.AI_ENCRYPTION_KEY }; }
  async saveMicrosoft(ctx: AuthedContext, input: MicrosoftApp) {
    const value = { clientId: input.clientId, ciphertext: encryptSecret(input.clientSecret, this.key(), MICROSOFT_CONTEXT), hint: `…${input.clientSecret.slice(-4)}` };
    await this.db.system.$transaction(async (tx) => {
      await tx.systemSetting.upsert({ where: { key: MICROSOFT_SETTING }, create: { key: MICROSOFT_SETTING, value }, update: { value } });
      await this.audit.record(tx, ctx, 'admin.microsoft_saved', null, { clientId: input.clientId, hint: value.hint });
    });
    this.tokens.clear();
  }
  async removeMicrosoft(ctx: AuthedContext) {
    await this.db.system.$transaction(async (tx) => { await tx.systemSetting.deleteMany({ where: { key: MICROSOFT_SETTING } }); await this.audit.record(tx, ctx, 'admin.microsoft_removed', null); });
    this.tokens.clear();
  }
}

const item = (c: PersonalConnection): PersonalAccountItem => ({ id: c.id, purpose: c.purpose, kind: c.kind, name: c.name, account: c.kind === 'ICS' ? c.account.split(' ')[0]! : c.account, errorCode: c.errorCode as ErrorCode | null, canWrite: c.kind !== 'ICS', createdAt: c.createdAt.toISOString() });
