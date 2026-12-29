import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { BillingProfileInput, Currency, ErrorCode } from '@omniai/shared';

export class GatewayError extends Error {
  override readonly name = 'GatewayError';
  constructor(readonly code: Extract<ErrorCode, 'GATEWAY_KEY' | 'GATEWAY_DOMAIN' | 'GATEWAY_REFUSED' | 'GATEWAY_UNREACHABLE'>, readonly said = '') { super(`${code}: ${said}`); }
}
/** Money that arrived. `invoiceId` is the order it pays; a renewal only knows its agreement. */
export interface Charge { paymentId: string; invoiceId: string | null; subscriptionId: string | null; customerId: string | null; amountCents: number; currency: string; method: string; paidAt: Date }
/** What the gateways report, in the same words. */
export type GatewayEvent =
  | ({ type: 'paid' } & Charge)
  | { type: 'failed'; subscriptionId: string; paymentId: string | null; amountCents: number; currency: string; reason: string }
  /** The gateway will not charge any more. */
  | { type: 'ended'; subscriptionId: string }
  | { type: 'refunded' | 'chargeback' | 'refundRefused'; paymentId: string }
  | { type: 'ignored' };
export interface Order { id: string; title: string; monthly: boolean; amountCents: number; currency: Currency; buyer: BillingProfileInput; back: string; cancelled: string }
type Fields = Record<string, unknown>;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
async function call(url: string, init: RequestInit): Promise<{ status: number; body: Fields }> {
  try {
    const res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    let body: Fields = {};
    try { body = JSON.parse(text) as Fields; } catch { /* an error page */ }
    return { status: res.status, body };
  } catch { throw new GatewayError('GATEWAY_UNREACHABLE'); }
}

// --- PayHere (Sri Lanka) ---

export interface PayHereConfig { merchantId: string; merchantSecret: string; appId: string; appSecret: string; sandbox: boolean; usd: boolean }
const md5 = (v: string) => createHash('md5').update(v).digest('hex').toUpperCase();
export const amountText = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
const centsOf = (text: string) => Math.round(Number(text) * 100);

export class PayHere {
  private readonly base: string;
  constructor(private readonly config: PayHereConfig, test?: string) { this.base = test ? `${test}/payhere` : config.sandbox ? 'https://sandbox.payhere.lk' : 'https://www.payhere.lk'; }

  /** PayHere is entered with a form that the customer's browser sends. The secret only goes into its checksum. */
  form(o: Order, notifyUrl: string): { url: string; fields: Record<string, string> } {
    const { merchantId, merchantSecret } = this.config, amount = amountText(o.amountCents), [first = '', ...rest] = o.buyer.name.split(/\s+/);
    return {
      url: `${this.base}/pay/checkout`,
      fields: {
        merchant_id: merchantId, return_url: o.back, cancel_url: o.cancelled, notify_url: notifyUrl, order_id: o.id, items: o.title, currency: o.currency, amount, hash: md5(merchantId + o.id + amount + o.currency + md5(merchantSecret)),
        first_name: first, last_name: rest.join(' ') || first, email: o.buyer.email, phone: o.buyer.phone, address: o.buyer.address, city: o.buyer.city, country: o.buyer.country, ...(o.monthly && { recurrence: '1 Month', duration: 'Forever' }),
      },
    };
  }

  verify(b: Fields): boolean {
    const { merchantId, merchantSecret } = this.config;
    return str(b.merchant_id) === merchantId && same(str(b.md5sig).toUpperCase(), md5(merchantId + str(b.order_id) + str(b.payhere_amount) + str(b.payhere_currency) + str(b.status_code) + md5(merchantSecret)));
  }
  static read(b: Fields, at: Date): GatewayEvent {
    const status = str(b.status_code), kind = str(b.message_type), subscriptionId = str(b.subscription_id) || null, paymentId = str(b.payment_id);
    if (kind === 'RECURRING_STOPPED' || kind === 'RECURRING_COMPLETE') return subscriptionId ? { type: 'ended', subscriptionId } : { type: 'ignored' };
    if (status === '-3') return { type: 'chargeback', paymentId };
    const money = { amountCents: centsOf(str(b.payhere_amount)), currency: str(b.payhere_currency) };
    if (status === '2' && paymentId) return { type: 'paid', paymentId, invoiceId: kind === 'RECURRING_INSTALLMENT_SUCCESS' ? null : str(b.order_id), subscriptionId, customerId: null, ...money, method: str(b.method), paidAt: at };
    // A first try that failed changes nothing: the customer sees it at PayHere and tries again.
    if (status === '-2' && kind === 'RECURRING_INSTALLMENT_FAILED' && subscriptionId) return { type: 'failed', subscriptionId, paymentId: paymentId || null, ...money, reason: str(b.status_message) };
    return { type: 'ignored' };
  }

  private async api(path: string, body?: object): Promise<unknown> {
    const { appId, appSecret } = this.config;
    const token = await call(`${this.base}/merchant/v1/oauth/token`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${appId}:${appSecret}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
    if (!str(token.body.access_token)) throw new GatewayError(token.status >= 500 ? 'GATEWAY_UNREACHABLE' : 'GATEWAY_KEY', str(token.body.error_description) || str(token.body.msg));
    const r = await call(`${this.base}/merchant/v1/${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${str(token.body.access_token)}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    // The key is right, but it may only be used from another domain.
    if (/access denied for the domain/i.test(str(r.body.msg))) throw new GatewayError('GATEWAY_DOMAIN', str(r.body.msg));
    if (r.status === 401 || r.body.status === -2) throw new GatewayError('GATEWAY_KEY', str(r.body.msg));
    if (r.body.status !== 1) throw new GatewayError(r.status >= 500 ? 'GATEWAY_UNREACHABLE' : 'GATEWAY_REFUSED', str(r.body.msg));
    return r.body.data;
  }
  /** Proves that the app key works and may be used from this server. */
  async check() { try { await this.api('subscription'); } catch (e) { if (!(e instanceof GatewayError && e.code === 'GATEWAY_REFUSED')) throw e; /* "found none" is fine */ } }
  async cancel(subscriptionId: string) {
    try { await this.api('subscription/cancel', { subscription_id: /^\d+$/.test(subscriptionId) ? Number(subscriptionId) : subscriptionId }); } catch (e) { if (!(e instanceof GatewayError && e.code === 'GATEWAY_REFUSED' && /already (cancelled|completed)/i.test(e.said))) throw e; }
  }
  async refund(paymentId: string, reason: string) { await this.api('payment/refund', { payment_id: paymentId, description: reason }); }
  /** The number of the agreement that an order began. */
  async agreement(orderId: string): Promise<string | null> {
    const data = await this.api('subscription').catch((e: unknown) => { if (e instanceof GatewayError && e.code === 'GATEWAY_REFUSED') return []; throw e; });
    return str((Array.isArray(data) ? (data as Fields[]) : []).find((x) => str(x.order_id) === orderId)?.subscription_id) || null;
  }
  /** Payments of an order, for a notification that never arrived. */
  async find(orderId: string, subscriptionId: string | null): Promise<Charge[]> {
    const data = await this.api(`payment/search?order_id=${encodeURIComponent(orderId)}`).catch((e: unknown) => { if (e instanceof GatewayError && e.code === 'GATEWAY_REFUSED') return []; throw e; });
    return (Array.isArray(data) ? (data as Fields[]) : []).filter((p) => str(p.status) === 'RECEIVED' && str(p.payment_id)).map((p) => ({
      paymentId: str(p.payment_id), invoiceId: orderId, subscriptionId, customerId: null, amountCents: centsOf(str(p.amount)), currency: str(p.currency), method: str((p.payment_method as Fields | undefined)?.method), paidAt: new Date(`${str(p.date).replace(' ', 'T')}+05:30`),
    })).map((c) => ({ ...c, paidAt: Number.isNaN(c.paidAt.getTime()) ? new Date() : c.paidAt }));
  }
}

// --- Stripe ---

export interface StripeConfig { secretKey: string; webhookSecret: string }
const STRIPE_VERSION = '2026-10-28.endive';
export const STRIPE_EVENTS = ['checkout.session.completed', 'invoice.paid', 'invoice.payment_failed', 'customer.subscription.updated', 'customer.subscription.deleted', 'charge.refunded', 'charge.dispute.created'];
const encode = (value: unknown, key = ''): string[] => (value === undefined || value === null ? [] : typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => encode(v, key ? `${key}[${k}]` : k)) : [`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`]);
const idOf = (v: unknown) => (v && typeof v === 'object' ? str((v as Fields).id) : str(v));
const at = (seconds: unknown) => new Date(Number(seconds) * 1000 || Date.now());

export class Stripe {
  private readonly base: string;
  constructor(private readonly config: StripeConfig, test?: string) { this.base = test ? `${test}/stripe/v1` : 'https://api.stripe.com/v1'; }
  static isTest = (key: string) => /^(sk|rk)_test_/.test(key);

  private async api(method: 'GET' | 'POST' | 'DELETE', path: string, params: object = {}, idempotencyKey?: string): Promise<Fields> {
    const data = encode(params).join('&');
    const r = await call(`${this.base}/${path}${method === 'GET' && data ? `?${data}` : ''}`, {
      method, headers: { authorization: `Bearer ${this.config.secretKey}`, 'stripe-version': STRIPE_VERSION, ...(method === 'POST' && { 'content-type': 'application/x-www-form-urlencoded' }), ...(idempotencyKey && { 'idempotency-key': idempotencyKey }) }, body: method === 'POST' ? data : undefined,
    });
    if (r.status < 400) return r.body;
    const said = str((r.body.error as Fields | undefined)?.message);
    throw new GatewayError(r.status === 401 || r.status === 403 ? 'GATEWAY_KEY' : r.status === 429 || r.status >= 500 ? 'GATEWAY_UNREACHABLE' : 'GATEWAY_REFUSED', said);
  }

  /** Tells Stripe where to report to. The secret for checking its messages is only shown in this answer. */
  async register(url: string): Promise<string> {
    const list = (await this.api('GET', 'webhook_endpoints', { limit: 100 })).data as { id: string; url: string }[] | undefined;
    for (const old of list?.filter((e) => e.url === url) ?? []) await this.api('DELETE', `webhook_endpoints/${old.id}`);
    return str((await this.api('POST', 'webhook_endpoints', { url, enabled_events: STRIPE_EVENTS, api_version: STRIPE_VERSION, description: 'OmniAI' })).secret);
  }

  async checkout(o: Order, customerId: string | null): Promise<{ url: string; sessionId: string }> {
    const metadata = { invoice_id: o.id };
    const s = await this.api('POST', 'checkout/sessions', {
      mode: o.monthly ? 'subscription' : 'payment', client_reference_id: o.id, success_url: o.back, cancel_url: o.cancelled, metadata, ...(customerId ? { customer: customerId } : { customer_email: o.buyer.email }),
      line_items: [{ quantity: 1, price_data: { currency: o.currency.toLowerCase(), unit_amount: o.amountCents, product_data: { name: o.title }, ...(o.monthly && { recurring: { interval: 'month' } }) } }],
      ...(o.monthly ? { subscription_data: { metadata } } : { payment_intent_data: { metadata } }),
    }, `checkout-${o.id}`);
    return { url: str(s.url), sessionId: str(s.id) };
  }
  private static session(s: Fields): GatewayEvent {
    if (s.payment_status !== 'paid') return { type: 'ignored' };
    return { type: 'paid', paymentId: s.mode === 'subscription' ? idOf(s.invoice) : idOf(s.payment_intent), invoiceId: str(s.client_reference_id), subscriptionId: idOf(s.subscription) || null, customerId: idOf(s.customer) || null, amountCents: Number(s.amount_total), currency: str(s.currency).toUpperCase(), method: 'card', paidAt: at(s.created) };
  }
  /** For a message that is late: asks about the order itself. */
  async sessionState(sessionId: string): Promise<GatewayEvent> { return Stripe.session(await this.api('GET', `checkout/sessions/${encodeURIComponent(sessionId)}`)); }
  private static invoice(i: Fields): Charge & { reason: string } {
    // Older messages name the agreement directly, newer ones under "parent".
    const details = ((i.parent as Fields | undefined)?.subscription_details ?? i.subscription_details) as Fields | undefined;
    const first = i.billing_reason === 'subscription_create';
    return { paymentId: str(i.id), invoiceId: first ? str((details?.metadata as Fields | undefined)?.invoice_id) || null : null, subscriptionId: idOf(details?.subscription ?? i.subscription) || null, customerId: idOf(i.customer) || null, amountCents: Number(i.amount_paid), currency: str(i.currency).toUpperCase(), method: 'card', paidAt: at((i.status_transitions as Fields | undefined)?.paid_at ?? i.created), reason: str(i.billing_reason) };
  }
  /** Paid months of an agreement, for messages that never arrived. */
  async paidInvoices(subscriptionId: string): Promise<Charge[]> {
    const list = (await this.api('GET', 'invoices', { subscription: subscriptionId, status: 'paid', limit: 12 })).data as Fields[] | undefined;
    return (list ?? []).filter((i) => i.billing_reason !== 'subscription_create').map(Stripe.invoice);
  }
  async cancel(subscriptionId: string) { try { await this.api('DELETE', `subscriptions/${encodeURIComponent(subscriptionId)}`); } catch (e) { if (!(e instanceof GatewayError && e.code === 'GATEWAY_REFUSED' && /no such subscription|cancell?ed/i.test(e.said))) throw e; } }
  async refund(paymentId: string) {
    const intent = paymentId.startsWith('in_') ? await this.intentOf(paymentId) : paymentId;
    try { await this.api('POST', 'refunds', { payment_intent: intent, reason: 'requested_by_customer' }, `refund-${intent}`); } catch (e) { if (!(e instanceof GatewayError && /already been refunded/i.test(e.said))) throw e; }
  }
  private async intentOf(invoiceId: string): Promise<string> {
    const list = (await this.api('GET', 'invoice_payments', { invoice: invoiceId, status: 'paid' })).data as { payment?: Fields }[] | undefined, id = idOf(list?.[0]?.payment?.payment_intent);
    if (!id) throw new GatewayError('GATEWAY_REFUSED', 'no payment was found for this invoice');
    return id;
  }
  /** Where customers change their card. */
  async portal(customerId: string, back: string) { return str((await this.api('POST', 'billing_portal/sessions', { customer: customerId, return_url: back })).url); }

  verify(raw: Buffer, header: string, now = Date.now()): boolean {
    const parts = header.split(',').map((p) => p.trim().split('=') as [string, string]), t = parts.find(([k]) => k === 't')?.[1];
    if (!t || !this.config.webhookSecret || Math.abs(now / 1000 - Number(t)) > 300) return false;
    const want = createHmac('sha256', this.config.webhookSecret).update(`${t}.`).update(raw).digest('hex');
    return parts.some(([k, v]) => k === 'v1' && !!v && same(v, want));
  }
  async read(event: Fields): Promise<GatewayEvent> {
    const o = ((event.data as Fields | undefined)?.object ?? {}) as Fields;
    switch (event.type) {
      case 'checkout.session.completed': return Stripe.session(o);
      case 'invoice.paid': { const { reason: _, ...c } = Stripe.invoice(o); return c.subscriptionId && c.amountCents > 0 ? { type: 'paid', ...c } : { type: 'ignored' }; }
      case 'invoice.payment_failed': { const c = Stripe.invoice(o); return c.subscriptionId && c.reason !== 'subscription_create' ? { type: 'failed', subscriptionId: c.subscriptionId, paymentId: null, amountCents: Number(o.amount_due), currency: c.currency, reason: '' } : { type: 'ignored' }; }
      case 'customer.subscription.updated': return o.cancel_at_period_end === true || !!o.cancel_at ? { type: 'ended', subscriptionId: str(o.id) } : { type: 'ignored' };
      case 'customer.subscription.deleted': return { type: 'ended', subscriptionId: str(o.id) };
      case 'charge.refunded': return o.refunded === true ? { type: 'refunded', paymentId: await this.ours(idOf(o.payment_intent)) } : { type: 'ignored' };
      case 'charge.dispute.created': return { type: 'chargeback', paymentId: await this.ours(idOf(o.payment_intent)) };
      default: return { type: 'ignored' };
    }
  }
  /** Months of a plan are kept under Stripe's invoice, single payments under the payment itself. */
  private async ours(intent: string): Promise<string> {
    const list = (await this.api('GET', 'invoice_payments', { payment: { type: 'payment_intent', payment_intent: intent } })).data as { invoice?: unknown }[] | undefined;
    return idOf(list?.[0]?.invoice) || intent;
  }
}

// --- Paddle: sells in its own name, so it also looks after tax and sends the customer a receipt ---

export interface PaddleConfig { apiKey: string; webhookSecret: string }
export const PADDLE_EVENTS = ['transaction.completed', 'subscription.updated', 'subscription.past_due', 'subscription.paused', 'subscription.canceled', 'adjustment.created', 'adjustment.updated'];
/** What OmniAI asks of the key, and a request that proves it. They name nothing that exists, so nothing is changed. */
const PADDLE_NEEDS = [['transaction.write', 'transactions'], ['adjustment.write', 'adjustments'], ['subscription.write', `subscriptions/sub_${'0'.repeat(26)}/cancel`], ['customer_portal_session.write', `customers/ctm_${'0'.repeat(26)}/portal-sessions`]] as const;
const list = (v: unknown) => (Array.isArray(v) ? (v as Fields[]) : []);
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Fields) : {});
const when = (v: unknown) => { const d = new Date(str(v)); return Number.isNaN(d.getTime()) ? new Date() : d; };

export class Paddle {
  private readonly base: string;
  constructor(private readonly config: PaddleConfig, test?: string) { this.base = test ? `${test}/paddle/api` : Paddle.isTest(config.apiKey) ? 'https://sandbox-api.paddle.com' : 'https://api.paddle.com'; }
  static isTest = (key: string) => key.startsWith('pdl_sdbx_');

  private async api(method: 'GET' | 'POST' | 'PATCH', path: string, body?: object): Promise<unknown> {
    const r = await call(`${this.base}/${path}`, { method, headers: { authorization: `Bearer ${this.config.apiKey}`, 'paddle-version': '1', ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
    if (r.status < 400) return r.body.data;
    const e = obj(r.body.error), said = [str(e.detail), ...list(e.errors).map((x) => `${str(x.field)}: ${str(x.message)}`)].filter(Boolean).join(' ');
    throw new GatewayError(r.status === 401 || r.status === 403 ? 'GATEWAY_KEY' : r.status === 429 || r.status >= 500 ? 'GATEWAY_UNREACHABLE' : 'GATEWAY_REFUSED', said);
  }

  /** Checks what the key may do, and prepares the account: payment page, messages, and the token for the browser. */
  async setUp(page: string, webhook: string): Promise<{ webhookSecret: string; clientToken: string }> {
    for (const [permission, path] of PADDLE_NEEDS) {
      await this.api('POST', path, {}).catch((e: unknown) => {
        if (!(e instanceof GatewayError) || e.code === 'GATEWAY_UNREACHABLE') throw e;
        if (e.code === 'GATEWAY_KEY') throw new GatewayError('GATEWAY_KEY', `${e.said} (${permission})`);
      });
    }
    // Paddle sells nothing without a payment link. One that is there may belong to another product, so it stays.
    if (!str(obj(await this.api('GET', 'settings/checkout-url')).default_url)) await this.api('PATCH', 'settings/checkout-url', { default_url: page });
    const old = list(await this.api('GET', 'notification-settings?per_page=200')).find((n) => n.destination === webhook), wanted = { description: 'OmniAI', subscribed_events: PADDLE_EVENTS };
    const hook = obj(old ? await this.api('PATCH', `notification-settings/${str(old.id)}`, { ...wanted, active: true }) : await this.api('POST', 'notification-settings', { ...wanted, destination: webhook, type: 'url', include_sensitive_fields: false }));
    const token = list(await this.api('GET', 'client-tokens?status=active&per_page=200')).find((c) => c.name === 'OmniAI' && c.status === 'active') ?? obj(await this.api('POST', 'client-tokens', { name: 'OmniAI' }));
    if (!str(hook.endpoint_secret_key) || !str(token.token)) throw new GatewayError('GATEWAY_REFUSED', 'no webhook secret or client-side token was given');
    return { webhookSecret: str(hook.endpoint_secret_key), clientToken: str(token.token) };
  }

  /** The price already includes tax, so the customer pays exactly what OmniAI shows. */
  async checkout(o: Order): Promise<string> {
    const t = obj(await this.api('POST', 'transactions', {
      collection_mode: 'automatic', currency_code: o.currency, custom_data: { invoice_id: o.id },
      items: [{ quantity: 1, price: { description: o.title, name: o.title, tax_mode: 'internal', unit_price: { amount: String(o.amountCents), currency_code: o.currency }, billing_cycle: o.monthly ? { interval: 'month', frequency: 1 } : null, quantity: { minimum: 1, maximum: 1 }, product: { name: o.title, tax_category: 'standard' } } }],
    }));
    if (!str(t.id)) throw new GatewayError('GATEWAY_REFUSED', 'no transaction was made');
    return str(t.id);
  }
  /**
   * The money of a finished transaction. Our own price counts, not what the card was charged: that can be another currency, or without tax
   * for a company abroad. As soon as anything about the order was changed, the total counts, does not fit, and a person looks at it.
   */
  private static charge(t: Fields): Charge | null {
    const items = list(t.items), totals = obj(obj(t.details).totals), origin = str(t.origin), first = origin === 'web' || origin === 'api', unit = obj(obj(items[0]?.price).unit_price);
    const plain = items.length === 1 && Number(items[0]!.quantity) === 1 && !items[0]!.proration && Number(totals.discount ?? 0) === 0 && (first || origin === 'subscription_recurring');
    const amountCents = Number(plain ? unit.amount : totals.total);
    if (!str(t.id) || !(Number(totals.total) > 0) || !(amountCents > 0)) return null; // changing a card is a transaction of nothing
    const paid = list(t.payments).find((p) => p.status === 'captured');
    return { paymentId: str(t.id), invoiceId: first ? str(obj(t.custom_data).invoice_id) || null : null, subscriptionId: str(t.subscription_id) || null, customerId: str(t.customer_id) || null, amountCents, currency: str(plain ? unit.currency_code : t.currency_code), method: str(obj(paid?.method_details).type) || 'card', paidAt: when(t.billed_at) };
  }
  static read(event: Fields): GatewayEvent {
    const d = obj(event.data), kind = str(event.event_type);
    if (kind === 'transaction.completed') { const c = Paddle.charge(d); return c ? { type: 'paid', ...c } : { type: 'ignored' }; }
    if (kind === 'subscription.past_due') { const unit = obj(obj(list(d.items)[0]?.price).unit_price); return { type: 'failed', subscriptionId: str(d.id), paymentId: null, amountCents: Number(unit.amount) || 0, currency: str(unit.currency_code), reason: '' }; }
    if (kind === 'subscription.canceled' || kind === 'subscription.paused') return { type: 'ended', subscriptionId: str(d.id) };
    if (kind === 'subscription.updated') return ['cancel', 'pause'].includes(str(obj(d.scheduled_change).action)) ? { type: 'ended', subscriptionId: str(d.id) } : { type: 'ignored' };
    if (kind === 'adjustment.created' || kind === 'adjustment.updated') {
      const paymentId = str(d.transaction_id), items = list(d.items), whole = d.type === 'full' || (items.length > 0 && items.every((i) => i.type === 'full'));
      if (d.action === 'chargeback') return { type: 'chargeback', paymentId };
      if (d.action === 'refund' && d.status === 'rejected') return { type: 'refundRefused', paymentId };
      if (d.action === 'refund' && d.status === 'approved' && whole) return { type: 'refunded', paymentId };
    }
    return { type: 'ignored' };
  }
  /** Names and card numbers are of no use here, so they are not kept. */
  static slim(event: Fields): Fields {
    const d = obj(event.data), keep = ['id', 'status', 'origin', 'items', 'currency_code', 'custom_data', 'subscription_id', 'customer_id', 'transaction_id', 'billed_at', 'scheduled_change', 'action', 'type'];
    return { event_id: event.event_id, event_type: event.event_type, data: { ...Object.fromEntries(keep.filter((k) => k in d).map((k) => [k, d[k]])), ...(d.details !== undefined && { details: { totals: obj(d.details).totals } }), ...(Array.isArray(d.payments) && { payments: list(d.payments).map((p) => ({ status: p.status, method_details: { type: obj(p.method_details).type } })) }) } };
  }
  /** For a message that is late: asks about the order itself. */
  async state(transactionId: string): Promise<GatewayEvent> {
    const t = obj(await this.api('GET', `transactions/${encodeURIComponent(transactionId)}`)), c = t.status === 'completed' ? Paddle.charge(t) : null;
    return c ? { type: 'paid', ...c } : { type: 'ignored' };
  }
  /** Paid months of an agreement, for messages that never arrived. */
  async paidMonths(subscriptionId: string): Promise<Charge[]> {
    return list(await this.api('GET', `transactions?subscription_id=${encodeURIComponent(subscriptionId)}&status=completed&origin=subscription_recurring&per_page=12`)).map(Paddle.charge).filter((c) => c !== null);
  }
  async cancel(subscriptionId: string) {
    const path = `subscriptions/${encodeURIComponent(subscriptionId)}`;
    try { await this.api('POST', `${path}/cancel`, { effective_from: 'immediately' }); } catch (e) {
      if (!(e instanceof GatewayError && e.code === 'GATEWAY_REFUSED') || obj(await this.api('GET', path)).status !== 'canceled') throw e;
    }
  }
  /** Paddle decides about most refunds itself. Until then the money is not on its way. */
  async refund(transactionId: string, reason: string): Promise<'done' | 'waiting'> {
    const a = obj(await this.api('POST', 'adjustments', { action: 'refund', type: 'full', transaction_id: transactionId, reason }));
    if (a.status === 'rejected') throw new GatewayError('GATEWAY_REFUSED');
    return a.status === 'approved' ? 'done' : 'waiting';
  }
  /** Where customers change their card. */
  async portal(customerId: string, subscriptionId: string) {
    return str(obj(obj(obj(await this.api('POST', `customers/${encodeURIComponent(customerId)}/portal-sessions`, { subscription_ids: [subscriptionId] })).urls).general).overview);
  }
  verify(raw: Buffer, header: string, now = Date.now()): boolean {
    const parts = header.split(';').map((p) => p.trim().split('=') as [string, string]), ts = parts.find(([k]) => k === 'ts')?.[1];
    if (!ts || !this.config.webhookSecret || !(Math.abs(now / 1000 - Number(ts)) <= 300)) return false;
    const want = createHmac('sha256', this.config.webhookSecret).update(`${ts}:`).update(raw).digest('hex');
    return parts.some(([k, v]) => k === 'h1' && !!v && same(v, want));
  }
}
