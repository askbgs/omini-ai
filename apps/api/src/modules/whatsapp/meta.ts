import { createHmac } from 'node:crypto';
import type { ErrorCode } from '@omniai/shared';
import { z } from 'zod';

/** What Meta answered, with its own error number. `problem` is what the interface explains. */
export class MetaError extends Error {
  constructor(readonly problem: ErrorCode, message: string, readonly code: number | null = null, readonly retry = false) { super(message); }
}

const errorSchema = z.object({ error: z.object({ message: z.string().default(''), code: z.number().default(0), error_user_msg: z.string().nullish(), error_data: z.object({ details: z.string().nullish() }).nullish() }) });
const id = z.union([z.string(), z.number()]).transform(String);
const debugSchema = z.object({ data: z.object({ app_id: id.optional(), is_valid: z.boolean(), expires_at: z.number().default(0), scopes: z.array(z.string()).default([]), granular_scopes: z.array(z.object({ scope: z.string(), target_ids: z.array(id).nullish() })).nullish() }) });
const phonesSchema = z.object({ data: z.array(z.object({ id, display_phone_number: z.string().default(''), verified_name: z.string().default(''), quality_rating: z.string().nullish(), platform_type: z.string().nullish() })) });
const templatesSchema = z.object({
  data: z.array(z.object({ id, name: z.string(), language: z.string(), category: z.string(), status: z.string(), rejected_reason: z.string().nullish(), components: z.array(z.looseObject({ type: z.string(), text: z.string().nullish(), format: z.string().nullish() })).default([]) })),
  paging: z.object({ cursors: z.object({ after: z.string().nullish() }).nullish(), next: z.string().nullish() }).nullish(),
});
export type MetaTemplate = z.output<typeof templatesSchema>['data'][number];
const RATE = new Set([4, 80007, 80008, 130429, 131048, 131056]);

export interface Recipient { phone: string | null; userId: string | null }
interface Credentials { token: string; secret: string }

/** The official WhatsApp Cloud API. One instance per connected account; the token never reaches logs or error texts. */
export class MetaClient {
  constructor(private readonly base: string, private readonly c: Credentials) {}

  private async call(method: 'GET' | 'POST' | 'DELETE', path: string, body?: object | FormData, options: { as?: string; timeoutMs?: number } = {}): Promise<unknown> {
    const url = new URL(`${this.base}/${path}`);
    // Proves to Meta that the caller knows the app secret, not only a leaked token.
    if (!options.as) url.searchParams.set('appsecret_proof', createHmac('sha256', this.c.secret).update(this.c.token).digest('hex'));
    let res: Response;
    try {
      res = await fetch(url, {
        method, signal: AbortSignal.timeout(options.timeoutMs ?? 20_000), redirect: 'error', body: body instanceof FormData ? body : body && JSON.stringify(body),
        headers: { authorization: `Bearer ${options.as ?? this.c.token}`, ...(body && !(body instanceof FormData) && { 'content-type': 'application/json' }) },
      });
    } catch (error) { throw new MetaError('WA_UNREACHABLE', (error as Error).name); }
    const json: unknown = await res.json().catch(() => null);
    if (res.ok) return json;
    const parsed = errorSchema.safeParse(json);
    if (!parsed.success) throw new MetaError('WA_UNREACHABLE', `status ${res.status}`);
    const e = parsed.data.error;
    const problem: ErrorCode = e.code === 190 ? 'WA_TOKEN_INVALID' : e.code === 10 || (e.code >= 200 && e.code < 300) ? 'WA_PERMISSIONS' : e.code === 131047 ? 'WA_WINDOW_CLOSED' : 'WA_REJECTED';
    throw new MetaError(problem, (e.error_user_msg ?? e.error_data?.details ?? e.message).slice(0, 500), e.code, RATE.has(e.code));
  }

  // --- Setting up ---

  /** Who the token belongs to and what it may do. Also proves that token and app secret belong together. */
  async inspect(): Promise<{ appId: string; expiresAt: Date | null; accounts: string[] }> {
    const look = async (as: string) => debugSchema.parse(await this.call('GET', `debug_token?input_token=${encodeURIComponent(this.c.token)}`, undefined, { as })).data;
    const mine = await look(this.c.token).catch((e: unknown) => { throw e instanceof MetaError && e.problem !== 'WA_UNREACHABLE' ? new MetaError('WA_TOKEN_INVALID', e.message, e.code) : e; });
    if (!mine.is_valid || !mine.app_id) throw new MetaError('WA_TOKEN_INVALID', 'the token is not valid');
    await look(`${mine.app_id}|${this.c.secret}`).catch((e: unknown) => { throw e instanceof MetaError && e.problem !== 'WA_UNREACHABLE' ? new MetaError('WA_SECRET_INVALID', e.message, e.code) : e; });
    for (const scope of ['whatsapp_business_management', 'whatsapp_business_messaging']) if (!mine.scopes.includes(scope)) throw new MetaError('WA_PERMISSIONS', `missing ${scope}`);
    const accounts = mine.granular_scopes?.find((s) => s.scope === 'whatsapp_business_management')?.target_ids ?? [];
    return { appId: mine.app_id, expiresAt: mine.expires_at ? new Date(mine.expires_at * 1000) : null, accounts };
  }

  async account(wabaId: string): Promise<{ id: string; name: string }> {
    return z.object({ id, name: z.string().default('WhatsApp') }).parse(await this.call('GET', `${wabaId}?fields=id,name`));
  }

  async numbers(wabaId: string) { return phonesSchema.parse(await this.call('GET', `${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating,platform_type&limit=100`)).data; }

  register(numberId: string, pin: string) { return this.call('POST', `${numberId}/register`, { messaging_product: 'whatsapp', pin }); }

  /** Where Meta sends this account's messages now: the account's own address, or else the app's. */
  async currentWebhook(appId: string, wabaId: string): Promise<{ app: string | null; account: string | null }> {
    const app = `${appId}|${this.c.secret}`;
    const subs = z.object({ data: z.array(z.object({ object: z.string(), callback_url: z.string().nullish(), active: z.boolean().default(true) })) }).parse(await this.call('GET', `${appId}/subscriptions`, undefined, { as: app })).data;
    const apps = z.object({ data: z.array(z.object({ whatsapp_business_api_data: z.object({ id }).nullish(), override_callback_uri: z.string().nullish() })) }).parse(await this.call('GET', `${wabaId}/subscribed_apps`)).data;
    return { app: subs.find((s) => s.object === 'whatsapp_business_account' && s.active)?.callback_url || null, account: apps.find((a) => a.whatsapp_business_api_data?.id === appId)?.override_callback_uri || null };
  }

  /** An app without a webhook gets ours. One that has a webhook keeps it, and only this account is pointed here. */
  async subscribe(appId: string, wabaId: string, webhook: { url: string; verifyToken: string }, appHasWebhook: boolean) {
    if (!appHasWebhook) await this.call('POST', `${appId}/subscriptions`, { object: 'whatsapp_business_account', callback_url: webhook.url, verify_token: webhook.verifyToken, fields: 'messages,message_template_status_update,user_id_update' }, { as: `${appId}|${this.c.secret}`, timeoutMs: 40_000 });
    await this.call('POST', `${wabaId}/subscribed_apps`);
    await this.call('POST', `${wabaId}/subscribed_apps`, { override_callback_uri: webhook.url, verify_token: webhook.verifyToken }, { timeoutMs: 40_000 });
  }

  /** Back to how it was: the app's own webhook, or nothing at all when the app only had ours. */
  async unsubscribe(wabaId: string, appHasOwnWebhook: boolean) {
    if (appHasOwnWebhook) await this.call('POST', `${wabaId}/subscribed_apps`); else await this.call('DELETE', `${wabaId}/subscribed_apps`);
  }

  // --- Messages ---

  private async send(numberId: string, to: Recipient, content: object): Promise<string> {
    const body = { messaging_product: 'whatsapp', recipient_type: 'individual', ...(to.phone ? { to: to.phone } : { recipient: to.userId }), ...content };
    // Only a refusal for speed is tried again. After any other trouble the message may have gone out.
    for (let attempt = 0; ; attempt++) {
      try { return z.object({ messages: z.array(z.object({ id: z.string() })).min(1) }).parse(await this.call('POST', `${numberId}/messages`, body)).messages[0]!.id; } catch (error) {
        if (!(error instanceof MetaError && error.retry) || attempt >= 2) throw error;
        await new Promise((r) => setTimeout(r, 2000 * 3 ** attempt));
      }
    }
  }
  text(numberId: string, to: Recipient, text: string) { return this.send(numberId, to, { type: 'text', text: { body: text, preview_url: false } }); }
  file(numberId: string, to: Recipient, kind: 'image' | 'document', mediaId: string, name: string, caption: string) { return this.send(numberId, to, { type: kind, [kind]: { id: mediaId, ...(caption && { caption }), ...(kind === 'document' && { filename: name }) } }); }
  template(numberId: string, to: Recipient, t: { name: string; language: string; params: string[] }) {
    return this.send(numberId, to, { type: 'template', template: { name: t.name, language: { code: t.language }, ...(t.params.length && { components: [{ type: 'body', parameters: t.params.map((text) => ({ type: 'text', text })) }] }) } });
  }
  /** Blue ticks for the customer, and "typing" while an answer is written. */
  read(numberId: string, messageId: string, typing: boolean) { return this.call('POST', `${numberId}/messages`, { messaging_product: 'whatsapp', status: 'read', message_id: messageId, ...(typing && { typing_indicator: { type: 'text' } }) }); }

  // --- Files ---

  async upload(numberId: string, bytes: Uint8Array, type: string, name: string): Promise<string> {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', type);
    form.append('file', new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), name);
    return z.object({ id }).parse(await this.call('POST', `${numberId}/media`, form, { timeoutMs: 60_000 })).id;
  }

  async download(mediaId: string, maxBytes: number): Promise<{ bytes: Buffer; type: string }> {
    const { url, mime_type } = z.object({ url: z.url(), mime_type: z.string().default('application/octet-stream') }).parse(await this.call('GET', encodeURIComponent(mediaId)));
    // The token goes along, so only to Meta's own servers.
    const target = new URL(url), own = new URL(this.base);
    if (!(target.origin === own.origin || (target.protocol === 'https:' && /(^|\.)(facebook\.com|fbsbx\.com|fbcdn\.net|whatsapp\.net)$/.test(target.hostname)))) throw new MetaError('WA_REJECTED', 'unexpected file address');
    const res = await fetch(target, { headers: { authorization: `Bearer ${this.c.token}` }, signal: AbortSignal.timeout(60_000), redirect: 'error' }).catch((e: Error) => { throw new MetaError('WA_UNREACHABLE', e.name); });
    if (!res.ok || !res.body) throw new MetaError('WA_UNREACHABLE', `file status ${res.status}`);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) { size += part.length; if (size > maxBytes) throw new MetaError('WA_REJECTED', 'the file is too large'); parts.push(part); }
    return { bytes: Buffer.concat(parts), type: mime_type.split(';')[0]!.trim() };
  }

  // --- Templates ---

  async templates(wabaId: string): Promise<MetaTemplate[]> {
    const all: MetaTemplate[] = [];
    for (let after = '', page = 0; page < 20; page++) {
      const r = templatesSchema.parse(await this.call('GET', `${wabaId}/message_templates?fields=id,name,language,category,status,rejected_reason,components&limit=100${after && `&after=${encodeURIComponent(after)}`}`));
      all.push(...r.data);
      after = r.paging?.next ? (r.paging.cursors?.after ?? '') : '';
      if (!after) break;
    }
    return all;
  }
  createTemplate(wabaId: string, t: { name: string; language: string; category: string; body: string; footer: string; examples: string[] }) {
    return this.call('POST', `${wabaId}/message_templates`, { name: t.name, language: t.language, category: t.category, components: [{ type: 'BODY', text: t.body, ...(t.examples.length && { example: { body_text: [t.examples] } }) }, ...(t.footer ? [{ type: 'FOOTER', text: t.footer }] : [])] });
  }
}
