import { GOOGLE_SERVICES, type ErrorCode, type GoogleService, type N8nWorkflow, type TelegramChat } from '@omniai/shared';
import { publicAddress, safeFetch, SafeFetchError, type SafeFetchOptions } from '@omniai/shared/server';
import pg from 'pg';

/** A refusal or outage on the other side. `detail` is what the other side said, for people to read. */
export class IntegrationError extends Error {
  override readonly name = 'IntegrationError';
  constructor(readonly code: ErrorCode, readonly detail = '', /** Trying again later can help, and nothing was done yet. */ readonly temporary = false) { super(`${code}: ${detail}`); }
}
export const fromFetch = (e: unknown): never => {
  if (e instanceof SafeFetchError) throw new IntegrationError(e.problem === 'blocked' ? 'CONNECTION_PRIVATE' : e.problem === 'too_large' ? 'WF_TOO_LARGE' : 'CONNECTION_UNREACHABLE', e.problem === 'unreachable' ? '' : e.message);
  throw e;
};

interface Call { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }
export async function json(url: string, { signal, ...call }: Call, refuse: (status: number, body: Record<string, unknown>) => IntegrationError): Promise<Record<string, unknown>> {
  let res: Response;
  try { res = await fetch(url, { ...call, redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]) }); } catch { throw new IntegrationError('CONNECTION_UNREACHABLE'); }
  const text = await res.text();
  if (text.length > 5_000_000) throw new IntegrationError('WF_TOO_LARGE');
  let body: Record<string, unknown> = {};
  try { body = text ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch { /* an error page */ }
  if (!res.ok) throw refuse(res.status, body);
  return body;
}

// --- Google ---

export interface GoogleApp { clientId: string; clientSecret: string }
/** `owns`: Google itself runs the mailbox, so the address surely belongs to this person today, not only when the Google account was made. */
export interface GooglePerson { id: string; email: string; name: string; owns: boolean }
export const googleRefusal = (status: number, body: Record<string, unknown>) => {
  const e = body.error as { message?: string; status?: string } | string | undefined;
  const said = typeof e === 'string' ? String(body.error_description ?? e) : (e?.message ?? '');
  if (e === 'invalid_grant' || status === 401) return new IntegrationError('CONNECTION_KEY', said);
  if (status === 403) return new IntegrationError('CONNECTION_PERMISSION', said);
  return new IntegrationError(status === 404 ? 'SHEET_NOT_FOUND' : status === 429 || status >= 500 ? 'CONNECTION_UNREACHABLE' : 'CONNECTION_REFUSED', said, status === 429);
};
type Row = Record<string, string>;

export class Google {
  private readonly at: Record<'account' | 'token' | 'revoke' | 'sheets' | 'drive' | 'gmail' | 'user', string>;
  constructor(test?: string) {
    this.at = test
      ? { account: `${test}/google/auth`, token: `${test}/google/token`, revoke: `${test}/google/revoke`, sheets: `${test}/google/sheets`, drive: `${test}/google/upload`, gmail: `${test}/google/gmail`, user: `${test}/google/user` }
      : { account: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', revoke: 'https://oauth2.googleapis.com/revoke', sheets: 'https://sheets.googleapis.com/v4/spreadsheets', drive: 'https://www.googleapis.com/upload/drive/v3/files', gmail: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', user: 'https://openidconnect.googleapis.com/v1/userinfo' };
  }

  consentUrl(app: GoogleApp, o: { redirect: string; state: string; challenge: string; services: GoogleService[] }) {
    const url = new URL(this.at.account);
    url.search = new URLSearchParams({ client_id: app.clientId, redirect_uri: o.redirect, response_type: 'code', scope: ['openid', 'email', ...o.services.map((s) => GOOGLE_SERVICES[s])].join(' '), access_type: 'offline', prompt: 'consent select_account', state: o.state, code_challenge: o.challenge, code_challenge_method: 'S256' }).toString();
    return url.href;
  }
  // Signing in only asks who somebody is, and keeps nothing.
  loginUrl(app: GoogleApp, o: { redirect: string; state: string; challenge: string; nonce: string }) {
    const url = new URL(this.at.account);
    url.search = new URLSearchParams({ client_id: app.clientId, redirect_uri: o.redirect, response_type: 'code', scope: 'openid email profile', prompt: 'select_account', state: o.state, nonce: o.nonce, code_challenge: o.challenge, code_challenge_method: 'S256' }).toString();
    return url.href;
  }
  /** The answer comes straight from Google over TLS, so its signature needs no check of its own. What it is about does. */
  async login(app: GoogleApp, code: string, redirect: string, verifier: string, nonce: string): Promise<GooglePerson> {
    const t = await this.token(app, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier });
    let c: Record<string, unknown> = {};
    try { c = JSON.parse(Buffer.from(String(t.id_token).split('.')[1] ?? '', 'base64url').toString()) as Record<string, unknown>; } catch { /* refused below */ }
    const email = String(c.email ?? '').trim().toLowerCase();
    if (!['https://accounts.google.com', 'accounts.google.com'].includes(String(c.iss)) || c.aud !== app.clientId || c.nonce !== nonce || !(Number(c.exp) * 1000 > Date.now()) || typeof c.sub !== 'string' || !c.sub || !email) throw new IntegrationError('CONNECTION_REFUSED', 'the answer of Google does not fit');
    if (c.email_verified !== true && c.email_verified !== 'true') throw new IntegrationError('CONNECTION_REFUSED', 'the address is not confirmed at Google');
    return { id: c.sub, email, name: String(c.name ?? '').replace(/[<>\r\n]/g, '').trim().slice(0, 80) || email.split('@')[0]!, owns: email.endsWith('@gmail.com') || (typeof c.hd === 'string' && !!c.hd) };
  }
  private token(app: GoogleApp, values: Record<string, string>) {
    return json(this.at.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, ...values }).toString() }, googleRefusal);
  }
  async exchange(app: GoogleApp, code: string, redirect: string, verifier: string) {
    const t = await this.token(app, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier });
    if (typeof t.refresh_token !== 'string' || typeof t.access_token !== 'string') throw new IntegrationError('CONNECTION_KEY', 'no lasting permission was given');
    // People can untick single permissions on Google's page.
    const granted = String(t.scope ?? '').split(' ');
    return { refreshToken: t.refresh_token, accessToken: t.access_token, services: (Object.keys(GOOGLE_SERVICES) as GoogleService[]).filter((s) => granted.includes(GOOGLE_SERVICES[s])) };
  }
  async refresh(app: GoogleApp, refreshToken: string) {
    const t = await this.token(app, { grant_type: 'refresh_token', refresh_token: refreshToken });
    return { accessToken: String(t.access_token), expiresAt: Date.now() + Number(t.expires_in ?? 3600) * 1000 };
  }
  async email(token: string) { return String((await json(this.at.user, { headers: auth(token) }, googleRefusal)).email ?? ''); }
  async revoke(token: string) { await json(`${this.at.revoke}?token=${encodeURIComponent(token)}`, { method: 'POST' }, googleRefusal).catch(() => undefined); }

  /** The first row names the columns, and every other row is handed over by those names. */
  private async table(token: string, id: string, sheet: string, signal: AbortSignal) {
    const all = (await json(`${this.at.sheets}/${id}/values/${encodeURIComponent(sheet ? `${quoted(sheet)}!A1:ZZ10001` : 'A1:ZZ10001')}?majorDimension=ROWS`, { headers: auth(token), signal }, googleRefusal)).values as unknown[][] | undefined;
    const head = (all?.[0] ?? []).map((c) => String(c).trim());
    if (!head.some(Boolean)) throw new IntegrationError('SHEET_COLUMN', '');
    return { head, rows: (all ?? []).slice(1).map((r) => r.map((c) => String(c ?? ''))) };
  }
  private columns(head: string[], values: { key: string; value: string }[]) {
    return values.map(({ key, value }) => { const i = head.findIndex((h) => h.toLowerCase() === key.trim().toLowerCase()); if (i < 0) throw new IntegrationError('SHEET_COLUMN', key); return { i, value: cell(value) }; });
  }
  async find(token: string, id: string, sheet: string, column: string, value: string, signal: AbortSignal): Promise<{ rows: Row[]; count: number }> {
    const { head, rows } = await this.table(token, id, sheet, signal);
    const at = column ? this.columns(head, [{ key: column, value }])[0]!.i : -1;
    const found = rows.filter((r) => (at < 0 ? r.some(Boolean) : (r[at] ?? '').trim().toLowerCase() === value.trim().toLowerCase())).map((r) => Object.fromEntries(head.flatMap((h, i) => (h ? [[h, r[i] ?? '']] : []))));
    return { rows: found.slice(0, 500), count: found.length };
  }
  async append(token: string, id: string, sheet: string, values: { key: string; value: string }[], signal: AbortSignal) {
    const { head } = await this.table(token, id, sheet, signal);
    const row: (string | number)[] = head.map(() => '');
    for (const c of this.columns(head, values)) row[c.i] = c.value;
    // RAW: what a stranger typed into a form can never become a formula.
    const r = await json(`${this.at.sheets}/${id}/values/${encodeURIComponent(sheet ? `${quoted(sheet)}!A1` : 'A1')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: 'POST', headers: auth(token, true), body: JSON.stringify({ values: [row] }), signal }, googleRefusal);
    return { range: String((r.updates as { updatedRange?: string } | undefined)?.updatedRange ?? '') };
  }
  async update(token: string, id: string, sheet: string, column: string, value: string, values: { key: string; value: string }[], signal: AbortSignal) {
    const { head, rows } = await this.table(token, id, sheet, signal);
    const at = this.columns(head, [{ key: column, value }])[0]!.i, row = rows.findIndex((r) => (r[at] ?? '').trim().toLowerCase() === value.trim().toLowerCase());
    if (row < 0) throw new IntegrationError('SHEET_NO_ROW', `${column} = ${value}`);
    const data = this.columns(head, values).map((c) => ({ range: `${sheet ? `${quoted(sheet)}!` : ''}${letters(c.i)}${row + 2}`, values: [[c.value]] }));
    await json(`${this.at.sheets}/${id}/values:batchUpdate`, { method: 'POST', headers: auth(token, true), body: JSON.stringify({ valueInputOption: 'RAW', data }), signal }, googleRefusal);
    return { row: row + 2 };
  }

  async save(token: string, name: string, content: string, format: 'document' | 'text', signal: AbortSignal) {
    const edge = `omniai${crypto.randomUUID()}`;
    const about = { name, mimeType: format === 'document' ? 'application/vnd.google-apps.document' : 'text/plain' };
    const body = `--${edge}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(about)}\r\n--${edge}\r\ncontent-type: text/plain; charset=UTF-8\r\n\r\n${content}\r\n--${edge}--`;
    const r = await json(`${this.at.drive}?uploadType=multipart&fields=id,webViewLink`, { method: 'POST', headers: { ...auth(token), 'content-type': `multipart/related; boundary=${edge}` }, body, signal }, googleRefusal);
    return { id: String(r.id), link: String(r.webViewLink ?? '') };
  }

  async mail(token: string, m: { to: string; subject: string; body: string; /** The conversation it belongs to, and the message it answers. */ threadId?: string; replyTo?: string }, signal?: AbortSignal) {
    const raw = [...(m.replyTo ? [`In-Reply-To: ${m.replyTo}`, `References: ${m.replyTo}`] : []), `To: ${m.to}`, `Subject: =?UTF-8?B?${Buffer.from(m.subject).toString('base64')}?=`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(m.body).toString('base64').replace(/.{76}/g, '$&\r\n')].join('\r\n');
    const r = await json(this.at.gmail, { method: 'POST', headers: auth(token, true), body: JSON.stringify({ raw: Buffer.from(raw).toString('base64url'), ...(m.threadId && { threadId: m.threadId }) }), signal }, googleRefusal);
    return { id: String(r.id) };
  }
}
export const auth = (token: string, isJson = false) => ({ authorization: `Bearer ${token}`, ...(isJson && { 'content-type': 'application/json' }) });
const quoted = (sheet: string) => `'${sheet.replaceAll("'", "''")}'`;
const letters = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letters(Math.floor(i / 26) - 1) + letters(i % 26));
/** Plain numbers become numbers, so the sheet can add them up. Phone numbers and codes keep their zeros and their plus. */
const cell = (v: string) => (/^-?(0|[1-9]\d{0,13})(\.\d{1,10})?$/.test(v.trim()) ? Number(v) : v);
export const spreadsheetId = (v: string) => { const id = /\/spreadsheets\/d\/([\w-]{20,})/.exec(v)?.[1] ?? v.trim(); if (!/^[\w-]{10,100}$/.test(id)) throw new IntegrationError('SHEET_NOT_FOUND', v.slice(0, 200)); return id; };

// --- Telegram ---

export class Telegram {
  private readonly base: string;
  constructor(test?: string) { this.base = test ? `${test}/telegram` : 'https://api.telegram.org'; }
  private async call(token: string, method: string, body: object, signal?: AbortSignal) {
    const r = await json(`${this.base}/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }, (status, b) => new IntegrationError(status === 401 || status === 404 ? 'CONNECTION_KEY' : status === 429 || status >= 500 ? 'CONNECTION_UNREACHABLE' : 'CONNECTION_REFUSED', String(b.description ?? ''), status === 429));
    return r.result;
  }
  async me(token: string) { const r = (await this.call(token, 'getMe', {})) as { username?: string; first_name?: string }; return { name: r.first_name ?? 'Telegram', account: r.username ? `@${r.username}` : '' }; }
  /** Groups and people that wrote to the bot in the last day. Telegram keeps no longer list. */
  async chats(token: string): Promise<TelegramChat[]> {
    const updates = (await this.call(token, 'getUpdates', { limit: 100, allowed_updates: ['message', 'my_chat_member', 'channel_post'] })) as Record<string, { chat?: { id: number; title?: string; first_name?: string; last_name?: string; username?: string } } | undefined>[];
    const chats = updates.flatMap((u) => [u.message?.chat, u.my_chat_member?.chat, u.channel_post?.chat]).filter((c) => !!c);
    return [...new Map(chats.map((c) => [c.id, { id: String(c.id), name: c.title ?? ([c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || String(c.id)) }])).values()];
  }
  async send(token: string, chatId: string, text: string, signal: AbortSignal) { const r = (await this.call(token, 'sendMessage', { chat_id: chatId, text }, signal)) as { message_id: number }; return { id: r.message_id }; }
}

// --- n8n, the one that belongs to the workspace ---

export class N8n {
  constructor(private readonly privateHosts: string[]) {}
  async workflows(url: string, apiKey: string): Promise<N8nWorkflow[]> {
    const res = await safeFetch(`${url}/api/v1/workflows?active=true&limit=200`, { headers: { 'x-n8n-api-key': apiKey, accept: 'application/json' }, allow: only(url), privateHosts: this.privateHosts, maxBytes: 20_000_000 }).catch(fromFetch);
    if (res.status === 401 || res.status === 403) throw new IntegrationError('CONNECTION_KEY');
    let list: { name?: string; nodes?: { type?: string; parameters?: { path?: string; httpMethod?: string } }[] }[];
    try { list = (JSON.parse(res.body.toString('utf8')) as { data: typeof list }).data; if (res.status !== 200 || !Array.isArray(list)) throw new Error(); } catch { throw new IntegrationError('CONNECTION_REFUSED', `${res.status}`); }
    return list.flatMap((w) => (w.nodes ?? []).filter((n) => n.type === 'n8n-nodes-base.webhook' && n.parameters?.path && ['GET', 'POST'].includes(n.parameters.httpMethod ?? 'GET'))
      .map((n) => ({ path: `${n.parameters!.httpMethod ?? 'GET'} ${n.parameters!.path}`, name: w.name ?? '' })));
  }
  async run(url: string, path: string, values: Record<string, unknown>, options: SafeFetchOptions) {
    const [, method, rest] = /^(GET|POST) ([\w\-./]{1,250})$/.exec(path) ?? [];
    if (!method || !rest || rest.includes('..')) throw new IntegrationError('CONNECTION_REFUSED', path);
    const target = new URL(`${url}/webhook/${rest}`);
    if (method === 'GET') for (const [k, v] of Object.entries(values)) target.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    const res = await safeFetch(target.href, { ...options, method, allow: only(url), privateHosts: this.privateHosts, timeoutMs: 120_000, headers: { accept: 'application/json', ...(method === 'POST' && { 'content-type': 'application/json' }) }, ...(method === 'POST' && { body: JSON.stringify(values) }) }).catch(fromFetch);
    if (res.status >= 400) throw new IntegrationError(res.status >= 500 ? 'CONNECTION_UNREACHABLE' : 'CONNECTION_REFUSED', `${res.status} ${res.body.toString('utf8').slice(0, 300)}`);
    return { status: res.status, data: parsed(res.body) };
  }
}
/** A saved key only ever goes to the server it was saved for, whatever that server answers. */
export const only = (url: string) => (u: URL) => u.origin === new URL(url).origin;
export const parsed = (body: Buffer): unknown => { if (body.includes(0)) throw new IntegrationError('CONNECTION_REFUSED', 'the reply is not text'); const text = body.toString('utf8'); try { return JSON.parse(text) as unknown; } catch { return text; } };

// --- PostgreSQL ---

export interface PostgresLogin { host: string; port: number; database: string; user: string; password: string; verify: boolean }
const MAX_ROWS = 1000, MAX_BYTES = 2_000_000;

/** One statement on a fresh, encrypted connection to a public server. The address is checked and then used, so the name cannot point elsewhere in between. */
export async function postgres(login: PostgresLogin, text: string, values: unknown[], privateHosts: string[], signal?: AbortSignal): Promise<{ rows: unknown[]; count: number }> {
  const trusted = privateHosts.includes(`${login.host}:${login.port}`);
  const address = trusted ? login.host : await publicAddress(login.host).catch(fromFetch);
  const client = new pg.Client({
    host: address as string, port: login.port, database: login.database, user: login.user, password: login.password, connectionTimeoutMillis: 10_000, statement_timeout: 30_000, application_name: 'OmniAI',
    ssl: trusted ? false : { rejectUnauthorized: login.verify, host: login.host, servername: /[a-z]/i.test(login.host) ? login.host : undefined },
  });
  client.on('error', () => undefined);
  // Cut, not a polite goodbye: that would wait for the rest of a huge answer.
  let cut: (e: IntegrationError) => void = () => undefined;
  const stop = () => { (client as unknown as { connection: { stream: { destroy(): void } } }).connection.stream.destroy(); cut(new IntegrationError('CONNECTION_UNREACHABLE')); };
  signal?.addEventListener('abort', stop, { once: true });
  // pg's own query_timeout swallows the errors of this kind of query.
  const timer = setTimeout(stop, 45_000);
  try {
    await client.connect();
    return await new Promise((resolve, reject) => {
      cut = reject;
      const rows: unknown[] = [];
      let size = 0;
      const query = new pg.Query({ text, values, queryMode: 'extended' } as pg.QueryConfig);
      // Counted while they come in, so a huge table is cut off instead of filling the memory.
      query.on('row', (row) => { size += JSON.stringify(row).length; if (rows.length >= MAX_ROWS || size > MAX_BYTES) { reject(new IntegrationError('WF_TOO_LARGE', `${MAX_ROWS}`)); stop(); return; } else rows.push(JSON.parse(JSON.stringify(row))); });
      query.on('end', (r) => resolve({ rows, count: r?.rowCount ?? rows.length }));
      query.on('error', reject);
      client.query(query);
    });
  } catch (error) {
    if (error instanceof IntegrationError) throw error;
    const e = error as Error & { code?: string };
    if (e.code === '28P01' || e.code === '28000') throw new IntegrationError('CONNECTION_KEY', e.message);
    if (e.code === '42501') throw new IntegrationError('CONNECTION_PERMISSION', e.message);
    if (/^[0-9A-Z]{5}$/.test(e.code ?? '')) throw new IntegrationError('CONNECTION_REFUSED', e.message);
    throw new IntegrationError('CONNECTION_UNREACHABLE', /certificate|SSL/i.test(e.message) ? e.message : '');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); stop(); }
}
