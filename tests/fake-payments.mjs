import { createHash, createHmac } from 'node:crypto';
const md5 = (v) => createHash('md5').update(v).digest('hex').toUpperCase();
export const PAYHERE = { merchantId: '1221149', merchantSecret: 'payhere-secret', appId: 'app-1', appSecret: 'app-secret', sandbox: false, usd: false };
export const STRIPE_KEY = 'sk_live_goodkey123', STRIPE_TEST_KEY = 'sk_test_goodkey123';
export const PADDLE_KEY = 'pdl_live_apikey_01goodkey4567890abcdef', PADDLE_TEST_KEY = 'pdl_sdbx_apikey_01goodkey4567890abcdef';

/** Stands in for PayHere, Stripe and Paddle: their payment pages, their APIs and the messages they send. */
export const newPayments = () => ({ payhere: { orders: {}, subs: {}, payments: [], cancelled: [], refunds: [], down: false, next: 320000000001, wrongDomain: false }, stripe: { hooks: [], sessions: {}, invoices: [], cancelled: [], refunds: [], next: 1, down: false }, paddle: { link: null, hooks: [], tokens: [], transactions: {}, cancelled: [], refunds: [], lacks: null, noDomain: false, next: 1, down: false } });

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
  if (url.pathname.startsWith('/paddle/')) return handlePaddle(req, res, url, state.paddle, json, body);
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
    if (p.wrongDomain) return json(200, { status: -2, msg: 'Access denied for the domain', data: null });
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
    if (![STRIPE_KEY, STRIPE_TEST_KEY].includes(String(req.headers.authorization).slice(7))) return refuse(401, 'Invalid API Key provided');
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

// --- Paddle ---

const id26 = (n) => String(n).padStart(26, '0');
export const signPaddle = (secret, raw, t = Math.floor(Date.now() / 1000)) => `ts=${t};h1=${createHmac('sha256', secret).update(`${t}:${raw}`).digest('hex')}`;
/** Sends a signed message to the address that OmniAI registered. */
export async function tellPaddle(d, type, data, id = `evt_${d.next++}`) {
  const hook = d.hooks.at(-1), raw = JSON.stringify({ event_id: id, event_type: type, occurred_at: new Date().toISOString(), data });
  return fetch(hook.destination, { method: 'POST', headers: { 'content-type': 'application/json', 'paddle-signature': signPaddle(hook.endpoint_secret_key, raw) }, body: raw });
}
/** A paid transaction as Paddle describes it. The customer sits in Germany, so a part of the price is tax. */
export function paidTransaction(t, more = {}) {
  const total = Number(t.items[0].price.unit_price.amount), monthly = !!t.items[0].price.billing_cycle;
  return { ...t, status: 'completed', origin: 'api', customer_id: `ctm_${id26(1)}`, subscription_id: monthly ? `sub_${t.id.slice(4)}` : null, billed_at: new Date().toISOString(), details: { totals: { subtotal: String(total - Math.round(total * 0.19 / 1.19)), tax: String(Math.round(total * 0.19 / 1.19)), discount: '0', total: String(total), grand_total: String(total) } }, payments: [{ status: 'error', method_details: { type: 'card', card: { last4: '0002', cardholder_name: 'N RAJAN' } } }, { status: 'captured', method_details: { type: 'card', card: { last4: '4242', cardholder_name: 'N RAJAN' } } }], ...more };
}
async function handlePaddle(req, res, url, d, json, body) {
  const refuse = (code, name, detail) => json(code, { error: { type: 'request_error', code: name, detail }, meta: { request_id: 'r' } });
  // The script that a page loads, and the window it opens in a frame from another site.
  if (url.pathname === '/paddle/v2/paddle.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(`
    (() => { const home = 'http://' + ${JSON.stringify(req.headers.host)}; let token, tell = () => {}, sandbox = false;
      window.Paddle = { Environment: { set: (e) => { sandbox = e === 'sandbox'; } }, Initialize: (o) => { token = o.token; tell = o.eventCallback; },
        Checkout: { open: (o) => { document.getElementById('paddle')?.remove(); const f = document.createElement('iframe'); f.id = 'paddle'; f.title = 'Paddle'; f.style.cssText = 'position:fixed;inset:0;margin:auto;width:420px;max-width:100%;height:420px;border:0;background:#fff';
          f.src = home + '/paddle/window?' + new URLSearchParams({ txn: o.transactionId, token, sandbox, email: o.customer?.email ?? '' }); document.body.append(f); } } };
      addEventListener('message', (e) => { if (e.origin !== home) return; if (e.data !== 'checkout.loaded') document.getElementById('paddle')?.remove(); tell({ name: e.data }); }); })();`);
  if (url.pathname === '/paddle/window') {
    const q = url.searchParams, t = d.transactions[q.get('txn')], ok = t && d.tokens.some((x) => x.token === q.get('token')) && q.get('sandbox') === String(q.get('token').startsWith('test_'));
    const say = (name) => `parent.postMessage('${name}', '*')`;
    return res.writeHead(200, { 'content-type': 'text/html' }).end(ok ? `<!doctype html><title>Paddle</title><h1>${t.items[0].price.product.name} ${t.currency_code} ${(t.items[0].price.unit_price.amount / 100).toFixed(2)}</h1><p>${q.get('email')}</p><button onclick="fetch('/paddle/paid?txn=${t.id}',{method:'POST'}).then(()=>${say('checkout.completed')})">Pay now</button><button onclick="${say('checkout.closed')}">Close</button><script>${say('checkout.loaded')}</script>` : `<script>${say('checkout.error')}</script>`);
  }
  if (url.pathname === '/paddle/paid') {
    const t = (d.transactions[url.searchParams.get('txn')] = paidTransaction(d.transactions[url.searchParams.get('txn')]));
    if (!d.silent) await tellPaddle(d, 'transaction.completed', t);
    return json(200, {});
  }

  if (d.down) return json(503, {});
  const key = String(req.headers.authorization).slice(7), at = url.pathname.slice('/paddle/api/'.length), [what, id, more] = at.split('/'), post = req.method === 'POST', test = key === PADDLE_TEST_KEY;
  if (![PADDLE_KEY, PADDLE_TEST_KEY].includes(key)) return refuse(403, 'authentication_malformed', 'Authentication header included, but incorrectly formatted.');
  if (d.lacks && at.startsWith(d.lacks) && post) return refuse(403, 'forbidden', "You aren't permitted to perform this request.");
  if (at === 'settings/checkout-url') {
    if (req.method === 'PATCH') { if (d.noDomain) return refuse(400, 'checkout_url_domain_not_approved', 'The domain is not approved for this account.'); d.link = body.default_url; }
    return json(200, { data: { default_url: d.link } });
  }
  if (what === 'notification-settings') {
    if (req.method === 'GET') return json(200, { data: d.hooks });
    if (req.method === 'PATCH') { const h = d.hooks.find((x) => x.id === id); Object.assign(h, body); return json(200, { data: h }); }
    const h = { id: `ntfset_${d.next++}`, endpoint_secret_key: `pdl_ntfset_${d.next}_secret`, active: true, ...body }; d.hooks.push(h); return json(201, { data: h });
  }
  if (what === 'client-tokens') {
    if (!post) return json(200, { data: d.tokens.filter((x) => x.token.startsWith(test ? 'test_' : 'live_')) });
    const c = { id: `ctkn_${d.next++}`, status: 'active', name: body.name, token: `${test ? 'test' : 'live'}_${id26(d.next)}` }; d.tokens.push(c); return json(201, { data: c });
  }
  if (at === 'transactions' && post) {
    const p = body.items?.[0]?.price;
    if (!p?.unit_price?.amount || !p.product?.name || !p.product.tax_category || !p.description) return refuse(400, 'bad_request', 'Invalid request.');
    if (!d.link) return refuse(400, 'transaction_default_checkout_url_not_set', 'No default payment link has been set for this account.');
    if (Number(p.unit_price.amount) < 70) return refuse(400, 'transaction_balance_less_than_charge_limit', 'The amount is below the minimum.');
    const t = { id: `txn_${id26(d.next++)}`, status: 'draft', origin: 'api', currency_code: body.currency_code, custom_data: body.custom_data, items: body.items.map((i) => ({ ...i, proration: null })) };
    d.transactions[t.id] = t; return json(201, { data: t });
  }
  if (at === 'transactions') return json(200, { data: Object.values(d.transactions).filter((t) => t.subscription_id === url.searchParams.get('subscription_id') && t.origin === url.searchParams.get('origin') && t.status === url.searchParams.get('status')) });
  if (what === 'transactions') return d.transactions[id] ? json(200, { data: d.transactions[id] }) : refuse(404, 'not_found', 'Entity not found');
  if (at === 'adjustments') {
    if (!body.transaction_id) return refuse(400, 'bad_request', 'Invalid request.');
    if (d.refunds.some((r) => r.transaction_id === body.transaction_id)) return refuse(400, 'adjustment_pending_refund_request', 'A refund is waiting already.');
    const a = { id: `adj_${d.next++}`, status: d.approves ? 'approved' : 'pending_approval', ...body }; d.refunds.push(a); return json(201, { data: a });
  }
  if (what === 'subscriptions') {
    if (/^sub_0+$/.test(id)) return refuse(404, 'not_found', 'Entity not found');
    if (!post) return json(200, { data: { id, status: d.cancelled.includes(id) ? 'canceled' : 'active' } });
    if (d.cancelled.includes(id)) return refuse(400, 'subscription_is_canceled_action_invalid', 'Cannot perform this action on a canceled subscription.');
    d.cancelled.push(id); return json(200, { data: { id, status: 'canceled' } });
  }
  if (what === 'customers' && more === 'portal-sessions') return /^ctm_0+$/.test(id) ? refuse(404, 'not_found', 'Entity not found') : json(201, { data: { urls: { general: { overview: `http://${req.headers.host}/paddle/portal/${id}` } } } });
  return refuse(404, 'not_found', 'Entity not found');
}
