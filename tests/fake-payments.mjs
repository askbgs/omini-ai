import { createHash, createHmac } from 'node:crypto';
const md5 = (v) => createHash('md5').update(v).digest('hex').toUpperCase();
export const PAYHERE = { merchantId: '1221149', merchantSecret: 'payhere-secret', appId: 'app-1', appSecret: 'app-secret', sandbox: true, usd: false };
export const STRIPE_KEY = 'sk_test_goodkey123';

/** Stands in for PayHere and Stripe: their payment pages, their APIs and the messages they send. */
export const newPayments = () => ({ payhere: { orders: {}, subs: {}, payments: [], cancelled: [], refunds: [], down: false, next: 320000000001 }, stripe: { hooks: [], sessions: {}, invoices: [], cancelled: [], refunds: [], next: 1, down: false } });

/** A message as PayHere sends it. */
export function payhereNote(o, more = {}) {
  const b = { merchant_id: PAYHERE.merchantId, order_id: o.order_id, payment_id: '', payhere_amount: o.amount, payhere_currency: o.currency, status_code: '2', method: 'VISA', status_message: 'Successfully completed', card_holder_name: 'N RAJAN', card_no: '************1292', ...more };
  return { ...b, md5sig: more.md5sig ?? md5(b.merchant_id + b.order_id + b.payhere_amount + b.payhere_currency + b.status_code + md5(PAYHERE.merchantSecret)) };
}
export const signStripe = (secret, raw, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
/** Stripe's months: the invoice as it stands in messages of today. */
export const stripeInvoice = (s, sub, reason, id) => ({ id, object: 'invoice', billing_reason: reason, amount_paid: s.amount, amount_due: s.amount, currency: s.currency, customer: 'cus_1', created: Math.floor(Date.now() / 1000), status_transitions: { paid_at: Math.floor(Date.now() / 1000) }, parent: { type: 'subscription_details', subscription_details: { subscription: sub, metadata: { invoice_id: s.order } } } });

export async function handlePayments(req, res, url, state, json) {
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8'), type = req.headers['content-type'] ?? '', form = type.includes('urlencoded') ? Object.fromEntries(new URLSearchParams(raw)) : {}, body = type.includes('json') && raw ? JSON.parse(raw) : form;
  const { payhere: p, stripe: s } = state, page = (html) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Test payment page</title><body>${html}`), go = (to) => res.writeHead(302, { location: to }).end();

  if (url.pathname === '/payhere/pay/checkout') {
    const want = md5(PAYHERE.merchantId + form.order_id + form.amount + form.currency + md5(PAYHERE.merchantSecret));
    if (form.hash !== want || !form.phone || !form.city) return json(400, { error: 'Unauthorized payment request' });
    p.orders[form.order_id] = form;
    return page(`<h1>${form.items} ${form.currency} ${form.amount}</h1><form method="post" action="/payhere/pay/done"><input type="hidden" name="order" value="${form.order_id}"><button>Pay now</button></form>`);
  }
  if (url.pathname === '/payhere/pay/done') {
    const o = p.orders[form.order], id = String(p.next++), sub = o.recurrence ? String(420000000000 + p.next) : undefined;
    p.payments.push({ payment_id: Number(id), order_id: o.order_id, date: '2026-12-29 10:00:00', status: 'RECEIVED', currency: o.currency, amount: Number(o.amount), payment_method: { method: 'VISA' } });
    if (sub) p.subs[sub] = o;
    if (!p.silent) await fetch(o.notify_url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(payhereNote(o, { payment_id: id, ...(sub && { subscription_id: sub, recurring: '1', message_type: 'AUTHORIZATION_SUCCESS', item_recurrence: '1 Month', item_rec_status: '0' }) })) });
    return go(o.return_url);
  }
  if (url.pathname.startsWith('/payhere/merchant/v1/')) {
    if (p.down) return json(503, {});
    const at = url.pathname.slice('/payhere/merchant/v1/'.length);
    if (at === 'oauth/token') return req.headers.authorization === `Basic ${Buffer.from(`${PAYHERE.appId}:${PAYHERE.appSecret}`).toString('base64')}` ? json(200, { access_token: 'pt-1', token_type: 'bearer', expires_in: 599 }) : json(401, { error: 'unauthorized', error_description: 'Bad credentials' });
    if (req.headers.authorization !== 'Bearer pt-1') return json(401, { error: 'invalid_token' });
    if (at === 'subscription') { const data = Object.entries(p.subs).map(([id, o]) => ({ subscription_id: Number(id), order_id: o.order_id, status: 'ACTIVE' })); return json(200, data.length ? { status: 1, msg: `Found ${data.length}`, data } : { status: -1, msg: 'No subscriptions found', data: null }); }
    if (at === 'subscription/cancel') { const id = String(body.subscription_id); if (p.cancelled.includes(id)) return json(200, { status: -1, msg: 'Subscription is already cancelled.', data: null }); p.cancelled.push(id); return json(200, { status: 1, msg: 'Successfully cancelled the subscription', data: null }); }
    if (at === 'payment/refund') { if (p.refunds.some((r) => r.payment_id === body.payment_id)) return json(200, { status: -1, msg: 'Already refunded', data: null }); p.refunds.push(body); return json(200, { status: 1, msg: 'Successfully processed the refund', data: 1 }); }
    if (at === 'payment/search') { const data = p.payments.filter((x) => x.order_id === url.searchParams.get('order_id')); return json(200, data.length ? { status: 1, msg: 'Payments', data } : { status: -1, msg: 'No payments found', data: null }); }
  }

  const refuse = (code, message) => json(code, { error: { message, type: 'invalid_request_error' } });
  if (url.pathname.startsWith('/stripe/pay/')) {
    const id = url.pathname.split('/').at(-1), x = s.sessions[id];
    if (req.method === 'GET') return page(`<h1>${x.name} ${x.currency.toUpperCase()} ${(x.amount / 100).toFixed(2)}</h1><form method="post"><button>Pay now</button></form>`);
    await payStripe(s, id);
    return go(x.success);
  }
  if (url.pathname.startsWith('/stripe/v1/')) {
    if (s.down) return json(500, {});
    if (req.headers.authorization !== `Bearer ${STRIPE_KEY}`) return refuse(401, 'Invalid API Key provided');
    const at = url.pathname.slice('/stripe/v1/'.length), id = at.split('/')[1];
    if (at === 'webhook_endpoints' && req.method === 'GET') return json(200, { data: s.hooks.map(({ secret: _, ...h }) => h) });
    if (at === 'webhook_endpoints') { const h = { id: `we_${s.next++}`, url: form.url, events: Object.entries(form).filter(([k]) => k.startsWith('enabled_events')).map(([, v]) => v), version: form.api_version, secret: `whsec_${s.next}` }; s.hooks.push(h); return json(200, h); }
    if (at.startsWith('webhook_endpoints/')) { s.hooks = s.hooks.filter((h) => h.id !== id); return json(200, { id, deleted: true }); }
    if (at === 'checkout/sessions') {
      const cs = `cs_${s.next++}`;
      s.sessions[cs] = { mode: form.mode, order: form.client_reference_id, amount: Number(form['line_items[0][price_data][unit_amount]']), currency: form['line_items[0][price_data][currency]'], name: form['line_items[0][price_data][product_data][name]'], interval: form['line_items[0][price_data][recurring][interval]'] ?? null, success: form.success_url, customer: form.customer ?? null, paid: false };
      return json(200, { id: cs, url: `http://${req.headers.host}/stripe/pay/${cs}` });
    }
    if (at.startsWith('checkout/sessions/')) return json(200, sessionObject(at.split('/')[2], s.sessions[at.split('/')[2]]));
    if (at === 'invoices') return json(200, { data: s.invoices.filter((i) => i.parent.subscription_details.subscription === url.searchParams.get('subscription')) });
    if (at === 'invoice_payments') {
      const inv = url.searchParams.get('invoice'), pi = url.searchParams.get('payment[payment_intent]');
      if (inv) return json(200, { data: [{ invoice: inv, status: 'paid', payment: { type: 'payment_intent', payment_intent: `pi_of_${inv}` } }] });
      return json(200, { data: pi.startsWith('pi_of_') ? [{ invoice: pi.slice(6), payment: { type: 'payment_intent', payment_intent: pi } }] : [] });
    }
    if (at === 'refunds') { s.refunds.push(form.payment_intent); return json(200, { id: 're_1', status: 'succeeded' }); }
    if (at === 'billing_portal/sessions') return json(200, { url: `http://${req.headers.host}/stripe/portal/${form.customer}` });
    if (at.startsWith('subscriptions/')) { if (s.cancelled.includes(id)) return refuse(404, `No such subscription: '${id}'`); s.cancelled.push(id); return json(200, { id, status: 'canceled' }); }
  }
  return refuse(404, 'unknown');
}
const sessionObject = (id, x) => ({ id, object: 'checkout.session', mode: x.mode, client_reference_id: x.order, payment_status: x.paid ? 'paid' : 'unpaid', amount_total: x.amount, currency: x.currency, customer: 'cus_1', created: Math.floor(Date.now() / 1000), ...(x.mode === 'subscription' ? { subscription: `sub_${id}`, invoice: `in_${id}` } : { payment_intent: `pi_${id}` }) });
/** Sends a signed message to the address that OmniAI registered. */
export async function tellStripe(s, type, object, id = `evt_${s.next++}`) {
  const hook = s.hooks.at(-1), raw = JSON.stringify({ id, object: 'event', type, data: { object } });
  return fetch(hook.url, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signStripe(hook.secret, raw) }, body: raw });
}
async function payStripe(s, id) {
  const x = s.sessions[id]; x.paid = true;
  if (x.mode === 'subscription') { const i = stripeInvoice(x, `sub_${id}`, 'subscription_create', `in_${id}`); s.invoices.push(i); if (!s.silent) await tellStripe(s, 'invoice.paid', i); }
  if (!s.silent) await tellStripe(s, 'checkout.session.completed', sessionObject(id, x));
}
