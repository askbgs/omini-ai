import { resolveProvider, syncModels } from '@omniai/ai';
import { CreditsService, withTenant } from '@omniai/database';
import { addMonth, afterCoupon, taxInside, type AdminBilling, type AdminPayment, type CheckoutStep, type InvoiceDetail, type InvoiceItem, type SubscriptionItem, type UsageReport } from '@omniai/shared';
import { aiConfig, loadEnv } from '@omniai/shared/server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { newPayments, PADDLE_KEY, PADDLE_TEST_KEY, paidTransaction, PAYHERE, payhereNote, signPaddle, signStripe, STRIPE_KEY, STRIPE_TEST_KEY, stripeInvoice } from '../../../tests/fake-payments.mjs';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { startFakeOpenRouter } from '../../../tests/fake-openrouter.mjs';
import { BillingService } from '../dist/modules/billing/billing.service.js';
import { startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>;
type User = Awaited<ReturnType<typeof t.signUp>>;
type Json = Record<string, unknown>;
interface Payments { payhere: { cancelled: string[]; refunds: Json[]; payments: Json[]; subs: Record<string, Json>; down: boolean; wrongDomain: boolean }; stripe: { hooks: { url: string; secret: string; events: string[] }[]; sessions: Record<string, Json & { order: string; amount: number; interval: string | null; customer: string | null; paid: boolean }>; invoices: Json[]; cancelled: string[]; refunds: string[] }; paddle: { link: string | null; hooks: { destination: string; endpoint_secret_key: string; subscribed_events: string[] }[]; tokens: Json[]; transactions: Record<string, Json & { id: string }>; cancelled: string[]; refunds: Json[]; lacks: string | null; noDomain: boolean; approves?: boolean } }
let fake: { state: { payments: Payments }; close: () => Promise<void> };
let admin: User, user: User, billing: BillingService;
const DAY = 86_400_000;
const me = () => ({ cookie: user.cookie, org: user.org });
const root = () => ({ cookie: admin.cookie });
const get = async <T>(path: string, who: object = me()) => (await t.api('get', path, who).expect(200)).body as T;
const sub = (who: object = me()) => get<SubscriptionItem>('/billing/subscription', who);
const wallet = async () => { const w = await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: user.org } }); return { all: Number(w.balance) / 1000, plan: Number(w.planBalance) / 1000 }; };
const until = async (fn: () => Promise<unknown>) => { for (const end = Date.now() + 6000; ;) { try { if (await fn()) return; } catch { /* not yet */ } if (Date.now() > end) throw new Error(`timed out: ${fn}`); await new Promise((r) => setTimeout(r, 25)); } };
const events = async () => until(async () => !(await t.prisma.billingEvent.count({ where: { processedAt: null, attempts: 0 } })));
const PROFILE = { name: 'Nila Rajan', email: 'nila@shop.lk', phone: '0771234567', address: '1 Main Street', city: 'Trincomalee', country: 'Sri Lanka', taxNumber: '' };
const buy = async (body: Json, who: object = me()) => (await t.api('post', '/billing/checkout', { ...who, body: { currency: 'LKR', gateway: 'PAYHERE', kind: 'PLAN', plan: 'PRO', ...body } }).expect(200)).body as CheckoutStep & { fields: Record<string, string>; url: string };

const note = (body: Json) => request(t.app.getHttpServer()).post('/api/v1/billing/webhooks/payhere').type('form').send(body);
let n = 0;
/** The customer pays at PayHere, which reports it. */
const payPayhere = async (o: { fields: Record<string, string> }, more: Json = {}) => {
  const f = o.fields, id = `P${++n}`, subscription = f.recurrence ? `S${n}` : undefined;
  if (subscription) fake.state.payments.payhere.subs[subscription] = f;
  await note(payhereNote(f, { payment_id: id, ...(subscription && { subscription_id: subscription, message_type: 'AUTHORIZATION_SUCCESS' }), ...more })).expect(200);
  await events();
  return { id, subscription: subscription!, fields: f };
};
const month = async (p: { subscription: string; fields: Record<string, string> }, more: Json = {}) => { const id = `P${++n}`; await note(payhereNote(p.fields, { payment_id: id, subscription_id: p.subscription, message_type: 'RECURRING_INSTALLMENT_SUCCESS', ...more })).expect(200); await events(); return id; };
const stripe = async (type: string, object: Json, id = `evt_${++n}`) => {
  const raw = JSON.stringify({ id, type, data: { object } });
  const r = await request(t.app.getHttpServer()).post('/api/v1/billing/webhooks/stripe').set('content-type', 'application/json').set('stripe-signature', signStripe(fake.state.payments.stripe.hooks.at(-1)!.secret, raw)).send(raw);
  await events();
  return r;
};
const payStripe = async (order: string) => { const [id, s] = Object.entries(fake.state.payments.stripe.sessions).find(([, x]) => x.order === order)!; s.paid = true; await stripe('checkout.session.completed', { id, mode: s.interval ? 'subscription' : 'payment', client_reference_id: order, payment_status: 'paid', amount_total: s.amount, currency: 'usd', customer: 'cus_1', created: 1, ...(s.interval ? { subscription: `sub_${id}`, invoice: `in_${id}` } : { payment_intent: `pi_${id}` }) }); return { id, sub: `sub_${id}`, invoice: `in_${id}`, order, amount: s.amount, currency: 'usd' }; };

beforeAll(async () => {
  fake = await startFakeOpenRouter(4556);
  process.env.OPENROUTER_API_KEY = 'sk-test-billing';
  t = await startApp();
  billing = t.app.get(BillingService);
  await t.prisma.providerCredential.deleteMany();
  await syncModels(t.prisma, await resolveProvider(t.prisma, aiConfig(loadEnv())));
  admin = await t.signUp('Badmin');
  await t.prisma.user.update({ where: { id: admin.userId }, data: { platformRole: 'ADMIN' } });
});
beforeEach(async () => { user = await t.signUp('Bnila'); });
afterAll(async () => {
  delete process.env.OPENROUTER_API_KEY;
  await t.prisma.systemSetting.deleteMany({ where: { key: { startsWith: 'billing' } } });
  await t.prisma.plan.updateMany({ data: { priceLkrCents: null, priceUsdCents: null } });
  await t.prisma.plan.update({ where: { key: 'FREE' }, data: { priceLkrCents: 0, priceUsdCents: 0, maxAgents: null, maxWorkflows: null, maxWhatsapp: null, video: true } });
  await t.stop(); await fake.close();
});

it('calculates months, discounts and tax', () => {
  expect(addMonth(new Date('2027-01-31T09:00:00Z'), 31).toISOString()).toBe('2027-02-28T09:00:00.000Z');
  expect(addMonth(new Date('2027-02-28T09:00:00Z'), 31).toISOString()).toBe('2027-03-31T09:00:00.000Z');
  expect(addMonth(new Date('2026-12-15T09:00:00Z'), 15).toISOString()).toBe('2027-01-15T09:00:00.000Z');
  expect(afterCoupon(999, 33)).toBe(669);
  expect(taxInside(118_00, 18)).toBe(18_00);
});

describe('setting up', () => {
  it('sells nothing until an administrator set prices and a gateway', async () => {
    expect((await t.api('post', '/billing/checkout', { ...me(), body: { kind: 'PLAN', plan: 'PRO', currency: 'LKR', gateway: 'PAYHERE' } }).expect(409)).body.error.code).toBe('GATEWAY_NOT_READY');
    expect(await get('/billing/ways')).toEqual({ LKR: [], USD: [], test: [] });
    expect(await get('/billing/packs')).toEqual([]);
    for (const path of ['/admin/billing', '/admin/billing/settings', '/admin/billing/payments', '/admin/billing/workspaces']) await t.api('get', path, me()).expect(403);
    const plan = { priceLkrCents: 990_000, priceUsdCents: 3500, monthlyCredits: 20_000, maxMembers: 10, maxAgents: 50, maxWorkflows: 25, maxWhatsapp: 1, video: true, customRoles: false, trialDays: 7, trialCredits: 1000, isActive: true };
    await t.api('put', '/admin/billing/plans/PRO', { ...me(), body: plan }).expect(403);
    await t.api('put', '/admin/billing/plans/PRO', { ...root(), body: plan }).expect(204);
    await t.api('put', '/admin/billing/plans/STARTER', { ...root(), body: { ...plan, priceLkrCents: 290_000, priceUsdCents: 1000, monthlyCredits: 5000, trialDays: 0, video: false } }).expect(204);
    await t.api('put', '/admin/billing/plans/FREE', { ...root(), body: { ...plan, trialDays: 0 } }).expect(400); // the free plan has no price
    await t.api('put', '/admin/billing/plans/FREE', { ...root(), body: { ...plan, priceLkrCents: null, priceUsdCents: null, monthlyCredits: 500, maxMembers: 3, maxAgents: 1, maxWorkflows: 1, maxWhatsapp: 0, video: false, trialDays: 0, trialCredits: 0 } }).expect(204);
    await t.api('put', '/admin/billing/settings', { ...root(), body: { seller: { name: 'EastWave Tech', email: '', phone: '', address: 'Trincomalee', city: '', country: 'Sri Lanka', taxNumber: 'V-1' }, taxPercent: 18, graceDays: 7 } }).expect(204);
  });

  it('tries the keys before it saves them, and never shows them again', async () => {
    expect((await t.api('put', '/admin/billing/settings/payhere', { ...root(), body: { ...PAYHERE, appSecret: 'wrong' } }).expect(409)).body.error.code).toBe('GATEWAY_KEY');
    await t.api('put', '/admin/billing/settings/payhere', { ...root(), body: PAYHERE }).expect(204);
    await t.api('put', '/admin/billing/settings/payhere', { ...root(), body: { ...PAYHERE, merchantSecret: '', appSecret: '' } }).expect(204); // keeps the saved ones
    expect((await t.api('put', '/admin/billing/settings/stripe', { ...root(), body: { secretKey: 'sk_test_wrongkey99' } }).expect(409)).body.error.code).toBe('GATEWAY_KEY');
    for (let i = 0; i < 2; i++) await t.api('put', '/admin/billing/settings/stripe', { ...root(), body: { secretKey: STRIPE_KEY } }).expect(204);
    expect(fake.state.payments.stripe.hooks).toMatchObject([{ url: 'http://localhost:3000/api/v1/billing/webhooks/stripe', events: expect.arrayContaining(['invoice.paid']) }]); // the old one was replaced
    const shown = await t.api('get', '/admin/billing/settings', root()).expect(200);
    expect(shown.body).toMatchObject({ payhere: { merchantId: PAYHERE.merchantId, hint: '…cret', sandbox: false }, stripe: { hint: '…y123', test: false }, paddle: null });
    const stored = JSON.stringify(await t.prisma.systemSetting.findMany());
    for (const secret of [PAYHERE.merchantSecret, PAYHERE.appSecret, STRIPE_KEY, fake.state.payments.stripe.hooks[0]!.secret]) { expect(shown.text).not.toContain(secret); expect(stored).not.toContain(secret); }
    await t.api('put', '/admin/billing/settings/bank', { ...root(), body: { enabled: true, details: '' } }).expect(400);
    await t.api('put', '/admin/billing/settings/bank', { ...root(), body: { enabled: true, details: 'Bank of Ceylon, 123' } }).expect(204);
    expect(await get('/billing/ways')).toEqual({ LKR: ['PAYHERE', 'MANUAL'], USD: ['STRIPE', 'MANUAL'], test: [] });
  });

  it('says what to do when PayHere allows the key only for another domain', async () => {
    fake.state.payments.payhere.wrongDomain = true;
    const r = await t.api('put', '/admin/billing/settings/payhere', { ...root(), body: PAYHERE }).expect(409);
    fake.state.payments.payhere.wrongDomain = false;
    expect(r.body.error).toMatchObject({ code: 'GATEWAY_DOMAIN', details: [{ field: 'said', message: 'Access denied for the domain' }] });
  });

  it('lets only administrators pay in test mode', async () => {
    await t.api('put', '/admin/billing/settings/payhere', { ...root(), body: { ...PAYHERE, sandbox: true, usd: true } }).expect(204);
    await t.api('put', '/admin/billing/settings/stripe', { ...root(), body: { secretKey: STRIPE_TEST_KEY } }).expect(204);
    await t.api('put', '/admin/billing/settings/paddle', { ...root(), body: { apiKey: PADDLE_TEST_KEY } }).expect(204);
    // Test cards are printed in every manual: with them, anybody could have credits for nothing.
    expect(await get('/billing/ways')).toEqual({ LKR: ['MANUAL'], USD: ['MANUAL'], test: [] });
    await t.api('put', '/billing/profile', { ...me(), body: PROFILE }).expect(204);
    for (const [currency, gateway] of [['LKR', 'PAYHERE'], ['USD', 'PAYHERE'], ['USD', 'STRIPE'], ['USD', 'PADDLE']]) expect((await t.api('post', '/billing/checkout', { ...me(), body: { kind: 'PLAN', plan: 'PRO', currency, gateway } }).expect(409)).body.error.code).toBe('GATEWAY_NOT_READY');
    expect(await t.prisma.invoice.count({ where: { organizationId: user.org } })).toBe(0);
    const boss = { cookie: admin.cookie, org: admin.org };
    expect(await get('/billing/ways', boss)).toEqual({ LKR: ['PAYHERE', 'MANUAL'], USD: ['STRIPE', 'PADDLE', 'PAYHERE', 'MANUAL'], test: ['PAYHERE', 'STRIPE', 'PADDLE'] });
    // An administrator tries it out. While that plan runs, the account cannot be changed under it.
    await t.api('put', '/billing/profile', { ...boss, body: PROFILE }).expect(204);
    await payPayhere(await buy({}, boss));
    expect(await sub(boss)).toMatchObject({ plan: 'PRO', gateway: 'PAYHERE' });
    expect((await t.api('put', '/admin/billing/settings/payhere', { ...root(), body: PAYHERE }).expect(409)).body.error.code).toBe('PAYMENT_CLOSED');
    await t.api('post', '/billing/cancel', boss).expect(204);
    await t.api('put', '/admin/billing/settings/payhere', { ...root(), body: PAYHERE }).expect(204);
    await t.api('put', '/admin/billing/settings/stripe', { ...root(), body: { secretKey: STRIPE_KEY } }).expect(204);
    await t.api('delete', '/admin/billing/settings/paddle', root()).expect(204);
    expect(await get('/billing/ways')).toEqual({ LKR: ['PAYHERE', 'MANUAL'], USD: ['STRIPE', 'MANUAL'], test: [] });
  });
});

describe('PayHere', () => {
  beforeEach(async () => { await t.api('put', '/billing/profile', { ...me(), body: PROFILE }).expect(204); });

  it('starts a plan when the money is confirmed, and not before', async () => {
    const o = await buy({});
    expect(o).toMatchObject({ type: 'form', url: 'http://localhost:4556/payhere/pay/checkout', fields: { amount: '9900.00', currency: 'LKR', recurrence: '1 Month', duration: 'Forever', first_name: 'Nila', last_name: 'Rajan', notify_url: 'http://localhost:3000/api/v1/billing/webhooks/payhere' } });
    expect(JSON.stringify(o)).not.toContain(PAYHERE.merchantSecret);
    expect(await sub()).toMatchObject({ plan: 'FREE' });
    // Without the right signature nothing is even stored.
    const before = await t.prisma.billingEvent.count();
    await note(payhereNote(o.fields, { payment_id: 'X', md5sig: 'A'.repeat(32) })).expect(401);
    await note({ ...payhereNote(o.fields, { payment_id: 'X', status_code: '-2' }), status_code: '2' }).expect(401); // a failed payment made to look paid
    await note({}).expect(401);
    expect(await t.prisma.billingEvent.count()).toBe(before);

    const paid = await payPayhere(o);
    expect(await sub()).toMatchObject({ plan: 'PRO', status: 'ACTIVE', gateway: 'PAYHERE', currency: 'LKR', priceCents: 990_000, canTry: false });
    expect(await wallet()).toEqual({ all: 20_500, plan: 20_000 }); // the 500 free credits stay
    const [i] = await get<InvoiceItem[]>('/billing/invoices');
    expect(i).toMatchObject({ number: expect.stringMatching(/^INV-20\d\d-\d{5}$/), status: 'PAID', totalCents: 990_000 });
    expect(await get<InvoiceDetail>(`/billing/invoices/${i!.id}`)).toMatchObject({ taxPercent: 18, taxCents: 151_017, buyer: PROFILE, seller: { name: 'EastWave Tech' } });
    // The same message again, twice at once, changes nothing.
    const again = payhereNote(o.fields, { payment_id: paid.id, subscription_id: paid.subscription, message_type: 'AUTHORIZATION_SUCCESS', status_message: 'again' });
    await Promise.all([note(again), note(again), note({ ...again })]);
    await events();
    expect(await wallet()).toEqual({ all: 20_500, plan: 20_000 });
    expect(await get<InvoiceItem[]>('/billing/invoices')).toHaveLength(1);
    expect(JSON.stringify(await t.prisma.billingEvent.findMany())).not.toMatch(/RAJAN|\*1292/);
  });

  it('renews every month: old plan credits end, bought ones stay', async () => {
    const paid = await payPayhere(await buy({})), first = await sub();
    await t.prisma.creditWallet.update({ where: { organizationId: user.org }, data: { balance: 5_500_000n, planBalance: 5_000_000n } });
    await month(paid);
    const next = await sub();
    expect(next.currentPeriodStart).toBe(first.currentPeriodEnd);
    expect(new Date(next.currentPeriodEnd!).getTime()).toBeGreaterThan(new Date(first.currentPeriodEnd!).getTime() + 27 * DAY);
    expect(await wallet()).toEqual({ all: 20_500, plan: 20_000 });
    const list = await get<InvoiceItem[]>('/billing/invoices');
    expect(list).toHaveLength(2);
    expect(new Set(list.map((i) => i.number)).size).toBe(2);
    // A new price is for new customers. This one keeps the old one.
    await t.prisma.plan.update({ where: { key: 'PRO' }, data: { priceLkrCents: 1_500_000 } });
    await month(paid);
    expect((await get<InvoiceItem[]>('/billing/invoices'))[0]).toMatchObject({ totalCents: 990_000, status: 'PAID' });
    expect(await wallet()).toEqual({ all: 20_500, plan: 20_000 }); // never two months at once
    await t.prisma.plan.update({ where: { key: 'PRO' }, data: { priceLkrCents: 990_000 } });
  });

  it('waits when a payment fails, and ends the plan after the days of grace', async () => {
    const paid = await payPayhere(await buy({}));
    const fail = { payment_id: `F${++n}`, subscription_id: paid.subscription, message_type: 'RECURRING_INSTALLMENT_FAILED', status_code: '-2', status_message: 'Insufficient funds' };
    await note(payhereNote(paid.fields, fail)).expect(200); await events();
    expect(await sub()).toMatchObject({ plan: 'PRO', status: 'PAST_DUE' });
    expect((await get<{ items: { type: string }[] }>('/notifications', { cookie: user.cookie })).items.map((x) => x.type)).toContain('billing.late');
    const end = new Date((await sub()).currentPeriodEnd!).getTime();
    await billing.sweep(new Date(end + 6 * DAY));
    expect((await sub()).plan).toBe('PRO');
    await month(paid); // the second try works
    expect(await sub()).toMatchObject({ plan: 'PRO', status: 'ACTIVE' });
    const later = new Date((await sub()).currentPeriodEnd!).getTime();
    await billing.sweep(new Date(later + DAY));
    expect((await sub()).status).toBe('PAST_DUE'); // no message came at all
    await billing.sweep(new Date(later + 8 * DAY));
    expect(await sub()).toMatchObject({ plan: 'FREE', status: 'ACTIVE', gateway: null });
    expect(fake.state.payments.payhere.cancelled).toContain(paid.subscription);
    expect((await wallet()).plan).toBe(500);
  });

  it('cancels at the gateway at once, and keeps the plan until the month is over', async () => {
    const paid = await payPayhere(await buy({}));
    fake.state.payments.payhere.down = true;
    await t.api('post', '/billing/cancel', me()).expect(204);
    expect(await sub()).toMatchObject({ plan: 'PRO', status: 'CANCELLED' });
    expect(fake.state.payments.payhere.cancelled).not.toContain(paid.subscription);
    fake.state.payments.payhere.down = false;
    await billing.sweep(); // tried again
    expect(fake.state.payments.payhere.cancelled).toContain(paid.subscription);
    await note(payhereNote(paid.fields, { subscription_id: paid.subscription, message_type: 'RECURRING_STOPPED', status_code: '-2' })); await events();
    expect(await sub()).toMatchObject({ plan: 'PRO', status: 'CANCELLED' });
    await billing.sweep(new Date(new Date((await sub()).currentPeriodEnd!).getTime() + 1000));
    expect(await sub()).toMatchObject({ plan: 'FREE', status: 'ACTIVE' });
    await t.api('post', '/billing/cancel', me()).expect(409);
  });

  it('changes the plan, stops the old agreement and keeps what is left', async () => {
    const small = await payPayhere(await buy({ plan: 'STARTER' }));
    expect(await wallet()).toEqual({ all: 5500, plan: 5000 });
    expect((await t.api('post', '/billing/checkout', { ...me(), body: { kind: 'PLAN', plan: 'STARTER', currency: 'LKR', gateway: 'PAYHERE' } }).expect(409)).body.error.code).toBe('PLAN_UNCHANGED');
    const big = await payPayhere(await buy({}));
    expect(await sub()).toMatchObject({ plan: 'PRO', priceCents: 990_000 });
    expect(await wallet()).toEqual({ all: 25_500, plan: 20_000 });
    expect(fake.state.payments.payhere.cancelled).toEqual(expect.arrayContaining([small.subscription]));
    expect(fake.state.payments.payhere.cancelled).not.toContain(big.subscription);
    // The old agreement charges once more all the same: noted for a person, nothing given out.
    await month(small);
    expect(await wallet()).toEqual({ all: 25_500, plan: 20_000 });
    expect((await get<{ items: AdminPayment[] }>('/admin/billing/payments?filter=problems', root())).items[0]).toMatchObject({ status: 'REVIEW', note: 'from an agreement that has ended', amountCents: 290_000 });
  });

  it('holds back a payment of the wrong amount', async () => {
    const o = await buy({}), f = { ...o.fields, amount: '1.00' };
    await note(payhereNote(f, { payment_id: `P${++n}`, subscription_id: `S${n}`, message_type: 'AUTHORIZATION_SUCCESS' })).expect(200); await events();
    expect((await sub()).plan).toBe('FREE');
    expect(fake.state.payments.payhere.cancelled).toContain(`S${n}`);
    const p = await t.prisma.payment.findFirstOrThrow({ where: { organizationId: user.org } });
    expect(p).toMatchObject({ status: 'REVIEW', note: 'expected 9900.00 LKR' });
    await t.api('post', `/admin/billing/payments/${p.id}/settle`, { ...root(), body: { note: 'Spoke to Nila' } }).expect(204);
  });

  it('sells credits that never end, once for each order', async () => {
    const { id: packId } = (await t.api('post', '/admin/billing/packs', { ...root(), body: { credits: 1000, priceLkrCents: 50_000, priceUsdCents: null, isActive: true } }).expect(201)).body;
    const o = await buy({ kind: 'CREDITS', packId, plan: undefined });
    expect(o.fields.recurrence).toBeUndefined();
    // Paid in two windows at the same moment: both payments are noted, the credits come once.
    const pay = (id: string) => billing.paid({ gateway: 'PAYHERE', payment: { paymentId: id, invoiceId: o.invoiceId, subscriptionId: null, customerId: null, amountCents: 50_000, currency: 'LKR', method: 'VISA', paidAt: new Date() } });
    await Promise.all([pay(`P${++n}`), pay(`P${++n}`)]);
    expect(await wallet()).toEqual({ all: 1500, plan: 500 });
    expect(await t.prisma.payment.findMany({ where: { organizationId: user.org }, orderBy: { status: 'asc' } })).toMatchObject([{ status: 'SUCCEEDED' }, { status: 'REVIEW' }]);
    expect((await t.api('post', '/billing/checkout', { ...me(), body: { kind: 'CREDITS', packId, currency: 'USD', gateway: 'STRIPE' } }).expect(409)).body.error.code).toBe('NOT_FOR_SALE');
    // The free month turns: its credits are new, the bought ones untouched.
    await billing.sweep(new Date(new Date((await sub()).currentPeriodEnd!).getTime() + 1000));
    expect(await wallet()).toEqual({ all: 1500, plan: 500 });
  });

  it('finds a payment whose message was lost', async () => {
    const o = await buy({});
    fake.state.payments.payhere.payments.push({ payment_id: 777, order_id: o.fields.order_id, status: 'RECEIVED', amount: 9900, currency: 'LKR', date: '2026-12-29 10:00:00', payment_method: { method: 'VISA' } });
    fake.state.payments.payhere.subs['4242'] = o.fields;
    expect((await t.api('post', `/billing/invoices/${o.invoiceId}/refresh`, me()).expect(200)).body.status).toBe('PAID');
    expect(await sub()).toMatchObject({ plan: 'PRO' });
    expect((await t.prisma.subscription.findUniqueOrThrow({ where: { organizationId: user.org } })).gatewaySubscriptionId).toBe('4242');
    // A month later the renewal message is lost, too.
    fake.state.payments.payhere.payments.push({ payment_id: 778, order_id: o.fields.order_id, status: 'RECEIVED', amount: 9900, currency: 'LKR', date: '2027-01-29 10:00:00', payment_method: { method: 'VISA' } });
    const end = new Date((await sub()).currentPeriodEnd!);
    await billing.sweep(new Date(end.getTime() + 7 * 3_600_000));
    expect(await sub()).toMatchObject({ plan: 'PRO', status: 'ACTIVE', currentPeriodStart: end.toISOString() });
  });

  it('gives money back once, and takes back what it bought', async () => {
    const paid = await payPayhere(await buy({})), p = await t.prisma.payment.findFirstOrThrow({ where: { gatewayPaymentId: paid.id } });
    await t.prisma.creditWallet.update({ where: { organizationId: user.org }, data: { balance: 12_000_000n, planBalance: 11_500_000n } });
    await t.api('post', `/admin/billing/payments/${p.id}/refund`, { ...me(), body: { reason: 'x' } }).expect(403);
    await t.api('post', `/admin/billing/payments/${p.id}/refund`, { ...root(), body: { reason: 'Bought by mistake' } }).expect(204);
    await t.api('post', `/admin/billing/payments/${p.id}/refund`, { ...root(), body: { reason: 'again' } }).expect(409);
    expect(fake.state.payments.payhere.refunds.filter((r) => r.payment_id === paid.id)).toHaveLength(1);
    expect(fake.state.payments.payhere.cancelled).toContain(paid.subscription);
    expect(await sub()).toMatchObject({ plan: 'FREE' });
    expect(await wallet()).toEqual({ all: 500, plan: 500 }); // nothing but the free month
    expect((await get<InvoiceItem[]>('/billing/invoices'))[0]).toMatchObject({ status: 'REFUNDED', number: expect.any(String) });
  });
});

describe('Stripe', () => {
  beforeEach(async () => { await t.api('put', '/billing/profile', { ...me(), body: PROFILE }).expect(204); });
  const dollars = (more: Json = {}) => buy({ currency: 'USD', gateway: 'STRIPE', ...more });

  it('starts, renews and ends a plan', async () => {
    const o = await dollars();
    expect(o).toMatchObject({ type: 'redirect', url: expect.stringContaining('/stripe/pay/cs_') });
    const paid = await payStripe(o.invoiceId);
    expect(await sub()).toMatchObject({ plan: 'PRO', gateway: 'STRIPE', currency: 'USD', priceCents: 3500 });
    // Stripe reports the first month a second time as an invoice.
    await stripe('invoice.paid', stripeInvoice(paid, paid.sub, 'subscription_create', paid.invoice));
    expect(await wallet()).toEqual({ all: 20_500, plan: 20_000 });
    const start = (await sub()).currentPeriodEnd;
    const event = stripeInvoice(paid, paid.sub, 'subscription_cycle', `in_${++n}`);
    await stripe('invoice.paid', event, 'evt_same'); await stripe('invoice.paid', event, 'evt_same');
    expect((await sub()).currentPeriodStart).toBe(start);
    expect(await get<InvoiceItem[]>('/billing/invoices')).toHaveLength(2);
    expect((await t.api('post', '/billing/portal', me()).expect(200)).body.url).toContain('/stripe/portal/cus_1');
    await stripe('invoice.payment_failed', { ...stripeInvoice(paid, paid.sub, 'subscription_cycle', 'in_x'), amount_paid: 0 });
    expect((await sub()).status).toBe('PAST_DUE');
    await stripe('customer.subscription.deleted', { id: paid.sub });
    expect(await sub()).toMatchObject({ plan: 'FREE', status: 'ACTIVE' });
  });
  it('believes only signed and fresh messages', async () => {
    const raw = JSON.stringify({ id: 'evt_bad', type: 'invoice.paid', data: { object: {} } }), secret = fake.state.payments.stripe.hooks.at(-1)!.secret;
    const send = (header: string, body = raw) => request(t.app.getHttpServer()).post('/api/v1/billing/webhooks/stripe').set('content-type', 'application/json').set('stripe-signature', header).send(body);
    await send(signStripe('whsec_other', raw)).expect(401);
    await send(signStripe(secret, raw), raw.replace('evt_bad', 'evt_worse')).expect(401);
    await send(signStripe(secret, raw, Math.floor(Date.now() / 1000) - 3600)).expect(401);
    await send('nonsense').expect(401);
    expect(await t.prisma.billingEvent.count({ where: { eventKey: { startsWith: 'evt_bad' } } })).toBe(0);
  });
  it('handles refunds and disputes made at Stripe', async () => {
    const paid = await payStripe((await dollars()).invoiceId);
    await stripe('charge.refunded', { refunded: false, payment_intent: `pi_of_${paid.invoice}` });
    expect((await sub()).plan).toBe('PRO'); // only a part of it
    await stripe('charge.refunded', { refunded: true, payment_intent: `pi_of_${paid.invoice}` });
    expect((await sub()).plan).toBe('FREE');
    expect(fake.state.payments.stripe.cancelled).toContain(paid.sub);
    const again = await payStripe((await dollars()).invoiceId);
    await stripe('charge.dispute.created', { payment_intent: `pi_of_${again.invoice}` });
    expect(await t.prisma.payment.findFirst({ where: { gatewayPaymentId: again.invoice } })).toMatchObject({ status: 'CHARGEBACK' });
  });
});

describe('Paddle', () => {
  const paddle = () => fake.state.payments.paddle;
  const tell = async (type: string, data: Json, id = `evt_p${++n}`) => {
    const raw = JSON.stringify({ event_id: id, event_type: type, data });
    const r = await request(t.app.getHttpServer()).post('/api/v1/billing/webhooks/paddle').set('content-type', 'application/json').set('paddle-signature', signPaddle(paddle().hooks.at(-1)!.endpoint_secret_key, raw)).send(raw);
    await events();
    return r;
  };
  const dollars = (more: Json = {}) => buy({ currency: 'USD', gateway: 'PADDLE', ...more });
  const idOf = (o: { url: string }) => new URL(o.url).searchParams.get('_ptxn')!;
  type Paid = Json & { id: string; subscription_id: string };
  const pay = async (o: { url: string }, more: Json = {}) => { const id = idOf(o), x = paidTransaction(paddle().transactions[id], more) as Paid; paddle().transactions[id] = x; await tell('transaction.completed', x); return x; };
  const again = (x: Paid, more: Json = {}) => ({ ...x, id: `txn_again${++n}`, origin: 'subscription_recurring', ...more });
  const paymentOf = (id: string) => t.prisma.payment.findFirstOrThrow({ where: { gatewayPaymentId: id } });
  beforeEach(async () => { await t.api('put', '/billing/profile', { ...me(), body: PROFILE }).expect(204); });

  it('prepares the account by itself, and names what the key may not do', async () => {
    const put = (apiKey: string) => t.api('put', '/admin/billing/settings/paddle', { ...root(), body: { apiKey } });
    expect((await t.api('get', '/billing/paddle').expect(409)).body.error.code).toBe('GATEWAY_NOT_READY');
    await put('sk_live_something').expect(400);
    await t.api('put', '/admin/billing/settings/paddle', { ...me(), body: { apiKey: PADDLE_KEY } }).expect(403);
    expect((await put(PADDLE_KEY.replace('good', 'evil')).expect(409)).body.error.code).toBe('GATEWAY_KEY');
    paddle().lacks = 'adjustments';
    expect((await put(PADDLE_KEY).expect(409)).body.error).toMatchObject({ code: 'GATEWAY_KEY', details: [{ message: expect.stringContaining('(adjustment.write)') }] });
    paddle().lacks = null; paddle().noDomain = true; paddle().link = null;
    expect((await put(PADDLE_KEY).expect(409)).body.error).toMatchObject({ code: 'GATEWAY_REFUSED', details: [{ message: expect.stringContaining('not approved') }] });
    paddle().noDomain = false; paddle().hooks = []; paddle().tokens = [];
    for (let i = 0; i < 2; i++) await put(PADDLE_KEY).expect(204);
    expect(paddle().link).toBe('http://localhost:3000/pay');
    expect(paddle().hooks).toMatchObject([{ destination: 'http://localhost:3000/api/v1/billing/webhooks/paddle', subscribed_events: expect.arrayContaining(['transaction.completed', 'adjustment.updated']) }]);
    expect(paddle().tokens).toHaveLength(1);
    expect((await t.api('get', '/billing/paddle').expect(200)).body).toEqual({ token: paddle().tokens[0]!.token, test: false });
    const shown = await t.api('get', '/admin/billing/settings', root()).expect(200), stored = JSON.stringify(await t.prisma.systemSetting.findMany());
    expect(shown.body.paddle).toEqual({ hint: '…cdef', test: false });
    for (const secret of [PADDLE_KEY, paddle().hooks[0]!.endpoint_secret_key]) { expect(shown.text).not.toContain(secret); expect(stored).not.toContain(secret); }
    paddle().link = 'https://other-product.example/buy';
    await put(PADDLE_KEY).expect(204);
    expect(paddle().link).toBe('https://other-product.example/buy'); // belongs to somebody else
  });

  it('starts, renews and ends a plan', async () => {
    const o = await dollars();
    expect(o).toMatchObject({ type: 'redirect', url: expect.stringMatching(/^http:\/\/localhost:3000\/pay\?_ptxn=txn_/) });
    expect(paddle().transactions[idOf(o)]).toMatchObject({ currency_code: 'USD', custom_data: { invoice_id: o.invoiceId }, items: [{ quantity: 1, price: { tax_mode: 'internal', unit_price: { amount: '3500', currency_code: 'USD' }, billing_cycle: { interval: 'month', frequency: 1 } } }] });
    expect(await sub()).toMatchObject({ plan: 'FREE' });
    const paid = await pay(o);
    expect(await sub()).toMatchObject({ plan: 'PRO', gateway: 'PADDLE', currency: 'USD', priceCents: 3500 });
    expect(await wallet()).toEqual({ all: 20_500, plan: 20_000 });
    // Paddle pays the tax, so none stands on our paper, although 18% are set.
    expect(await get<InvoiceDetail>(`/billing/invoices/${o.invoiceId}`)).toMatchObject({ status: 'PAID', totalCents: 3500, taxPercent: 0, taxCents: 0 });
    expect(JSON.stringify(await t.prisma.billingEvent.findMany({ where: { gateway: 'PADDLE' } }))).not.toMatch(/RAJAN|4242/);
    const end = (await sub()).currentPeriodEnd, next = again(paid);
    await tell('transaction.completed', next, 'evt_twice'); await tell('transaction.completed', next, 'evt_twice'); await tell('transaction.completed', next);
    expect((await sub()).currentPeriodStart).toBe(end);
    expect(await get<InvoiceItem[]>('/billing/invoices')).toHaveLength(2);
    expect(await wallet()).toEqual({ all: 20_500, plan: 20_000 });
    expect((await t.api('post', '/billing/portal', me()).expect(200)).body.url).toContain('/paddle/portal/ctm_');
    // Changing the card is a transaction without money.
    await tell('transaction.completed', again(paid, { origin: 'subscription_payment_method_change', details: { totals: { total: '0', discount: '0' } } }));
    expect(await get<InvoiceItem[]>('/billing/invoices')).toHaveLength(2);
    await tell('subscription.past_due', { id: paid.subscription_id, status: 'past_due', items: paid.items });
    expect((await sub()).status).toBe('PAST_DUE');
    await tell('transaction.completed', again(paid));
    expect((await sub()).status).toBe('ACTIVE');
    await tell('subscription.updated', { id: paid.subscription_id, scheduled_change: null });
    expect((await sub()).status).toBe('ACTIVE');
    await tell('subscription.updated', { id: paid.subscription_id, scheduled_change: { action: 'cancel' } });
    expect((await sub())).toMatchObject({ plan: 'PRO', status: 'CANCELLED' });
  });

  it('cancels at Paddle, and does not mind that it was done there already', async () => {
    const paid = await pay(await dollars());
    paddle().cancelled.push(paid.subscription_id);
    await t.api('post', '/billing/cancel', me()).expect(204);
    expect(await sub()).toMatchObject({ plan: 'PRO', status: 'CANCELLED' });
    expect(await t.prisma.gatewayCancellation.findFirst({ where: { gatewaySubscriptionId: paid.subscription_id } })).toMatchObject({ doneAt: expect.any(Date) });
    const other = await pay(await dollars({ plan: 'STARTER' }));
    await t.api('post', '/billing/cancel', me()).expect(204);
    expect(paddle().cancelled).toContain(other.subscription_id);
  });

  it('gives nothing for a changed order or somebody else’s number', async () => {
    const o = await dollars(), x = paddle().transactions[idOf(o)]!, item = (x.items as Json[])[0]!;
    // The browser may open a purchase of its own and claim that it pays this order.
    await tell('transaction.completed', paidTransaction({ ...x, id: 'txn_own' }, { origin: 'web', subscription_id: 'sub_own' }));
    expect((await sub()).plan).toBe('FREE');
    expect(await paymentOf('txn_own')).toMatchObject({ status: 'REVIEW', note: 'this payment belongs to another order' });
    expect(paddle().cancelled).toContain('sub_own');
    // Nor may it lower the price with a discount or more of something cheaper.
    await pay(o, { details: { totals: { total: '100', discount: '3400' } } });
    expect((await sub()).plan).toBe('FREE');
    expect(await paymentOf(idOf(o))).toMatchObject({ status: 'REVIEW', amountCents: 100 });
    const second = await dollars();
    await pay(second, { items: [{ ...item, quantity: 2 }], details: { totals: { total: '7000', discount: '0' } } });
    expect((await sub()).plan).toBe('FREE');
    // An order for a bank transfer cannot be paid by naming it at Paddle.
    const bank = await buy({ currency: 'USD', gateway: 'MANUAL' });
    await tell('transaction.completed', paidTransaction({ ...x, id: 'txn_bank', custom_data: { invoice_id: bank.invoiceId } }));
    expect((await sub()).plan).toBe('FREE');
  });

  it('takes our own price, also when the card is charged in euros or without tax', async () => {
    await pay(await dollars(), { currency_code: 'EUR', details: { totals: { total: '2541', discount: '0' } } });
    expect(await sub()).toMatchObject({ plan: 'PRO', currency: 'USD', priceCents: 3500 });
  });

  it('believes only signed and fresh messages', async () => {
    const raw = JSON.stringify({ event_id: 'evt_bad', event_type: 'transaction.completed', data: {} }), secret = paddle().hooks.at(-1)!.endpoint_secret_key, now = Math.floor(Date.now() / 1000);
    const send = (header: string, body = raw) => request(t.app.getHttpServer()).post('/api/v1/billing/webhooks/paddle').set('content-type', 'application/json').set('paddle-signature', header).send(body);
    for (const header of [signPaddle('other', raw), signPaddle(secret, raw, now - 3600), signPaddle(secret, raw).replace(/ts=\d+/, `ts=${now + 1}`), signPaddle(secret, raw).replace(/ts=\d+/, 'ts=x'), 'nonsense', `ts=${now};h1=`]) await send(header).expect(401);
    await send(signPaddle(secret, raw), raw.replace('evt_bad', 'evt_worse')).expect(401);
    expect(await t.prisma.billingEvent.count({ where: { eventKey: { startsWith: 'evt_bad' } } })).toBe(0);
    await send(signPaddle(secret, raw).replace(';h1', `;h1=${'0'.repeat(64)};h1`)).expect(200); // two while the secret is being changed
  });

  it('finds payments whose messages were lost', async () => {
    const o = await dollars(), id = idOf(o);
    await t.api('post', `/billing/invoices/${o.invoiceId}/refresh`, me()).expect(200);
    expect((await sub()).plan).toBe('FREE');
    const paid = paidTransaction(paddle().transactions[id]) as Paid; paddle().transactions[id] = paid;
    const redis = (billing as unknown as { redis: { del: (k: string) => Promise<unknown> } }).redis;
    await redis.del(`billing:ask:${o.invoiceId}`);
    expect((await t.api('post', `/billing/invoices/${o.invoiceId}/refresh`, me()).expect(200)).body.status).toBe('PAID');
    const next = again(paid), end = new Date((await sub()).currentPeriodEnd!); paddle().transactions[next.id] = next;
    await billing.sweep(new Date(end.getTime() + 7 * 3_600_000));
    expect(await sub()).toMatchObject({ plan: 'PRO', status: 'ACTIVE', currentPeriodStart: end.toISOString() });
  });

  it('waits with a refund until Paddle has agreed', async () => {
    const paid = await pay(await dollars()), p = await paymentOf(paid.id), refund = (body: Json = {}) => t.api('post', `/admin/billing/payments/${p.id}/refund`, { ...root(), body: { reason: 'Bought by mistake', takeCredits: false, ...body } });
    const row = async () => (await get<{ items: AdminPayment[] }>('/admin/billing/payments', root())).items.find((x) => x.id === p.id);
    await refund().expect(204);
    expect(paddle().refunds.at(-1)).toMatchObject({ action: 'refund', type: 'full', transaction_id: paid.id, reason: 'Bought by mistake' });
    expect(await sub()).toMatchObject({ plan: 'PRO', status: 'ACTIVE' });
    expect(await row()).toMatchObject({ status: 'SUCCEEDED', refundAsked: true, canRefund: false });
    await refund().expect(409);
    // Paddle says no: everything is as before, and the administrators hear about it.
    await tell('adjustment.updated', { id: 'adj_1', action: 'refund', type: 'full', status: 'rejected', transaction_id: paid.id });
    expect(await row()).toMatchObject({ status: 'SUCCEEDED', refundAsked: false, canRefund: true });
    expect((await get<{ items: { type: string }[] }>('/notifications', root())).items[0]!.type).toBe('billing.refundRefused');
    paddle().refunds = [];
    await refund().expect(204);
    await tell('adjustment.created', { id: 'adj_2', action: 'refund', type: 'full', status: 'pending_approval', transaction_id: paid.id });
    expect((await sub()).plan).toBe('PRO');
    await tell('adjustment.updated', { id: 'adj_2', action: 'refund', type: 'full', status: 'approved', transaction_id: paid.id });
    expect(await sub()).toMatchObject({ plan: 'FREE' });
    expect(await row()).toMatchObject({ status: 'REFUNDED', refundAsked: false });
    expect(await wallet()).toEqual({ all: 500, plan: 0 }); // as chosen when it was asked for: nothing bought is taken
    expect(paddle().cancelled).toContain(paid.subscription_id);
  });

  it('handles refunds and disputes made at Paddle', async () => {
    const paid = await pay(await dollars());
    await tell('adjustment.created', { action: 'refund', type: 'partial', status: 'approved', transaction_id: paid.id, items: [{ type: 'partial' }] });
    await tell('adjustment.created', { action: 'chargeback_warning', type: 'full', status: 'approved', transaction_id: paid.id });
    expect((await sub()).plan).toBe('PRO');
    await tell('adjustment.created', { action: 'refund', type: 'partial', status: 'approved', transaction_id: paid.id, items: [{ type: 'full' }] });
    expect((await sub()).plan).toBe('FREE');
    const other = await pay(await dollars());
    await tell('adjustment.created', { action: 'chargeback', type: 'full', status: 'approved', transaction_id: other.id });
    expect(await paymentOf(other.id)).toMatchObject({ status: 'CHARGEBACK' });
    paddle().approves = true;
    const third = await pay(await dollars());
    await t.api('post', `/admin/billing/payments/${(await paymentOf(third.id)).id}/refund`, { ...root(), body: { reason: 'At once' } }).expect(204);
    expect((await sub()).plan).toBe('FREE');
    paddle().approves = false;
  });

  it('keeps the customer numbers of Stripe and Paddle apart', async () => {
    await pay(await dollars({ plan: 'STARTER' }));
    const o = await buy({ currency: 'USD', gateway: 'STRIPE' });
    expect(Object.values(fake.state.payments.stripe.sessions).find((s) => s.order === o.invoiceId)!.customer).toBeNull();
    expect((await t.api('delete', '/admin/billing/settings/paddle', root()).expect(409)).body.error.code).toBe('PAYMENT_CLOSED'); // somebody still pays
  });
});

describe('bank transfer, coupons, trials and gifts', () => {
  beforeEach(async () => { await t.api('put', '/billing/profile', { ...me(), body: PROFILE }).expect(204); });

  it('waits for an administrator, and asks for the next month in time', async () => {
    const o = await buy({ gateway: 'MANUAL' });
    expect(o.type).toBe('bank');
    expect(await get<InvoiceDetail>(`/billing/invoices/${o.invoiceId}`)).toMatchObject({ status: 'OPEN', number: null, bankDetails: 'Bank of Ceylon, 123', reference: expect.stringMatching(/^OMNI-/) });
    await t.api('patch', `/billing/invoices/${o.invoiceId}/claim`, { ...me(), body: { note: 'Slip 4711' } }).expect(204);
    const [w] = (await get<{ items: AdminPayment[] }>('/admin/billing/payments?filter=waiting', root())).items.filter((x) => x.id === o.invoiceId);
    expect(w).toMatchObject({ type: 'order', status: 'WAITING', note: 'Slip 4711' });
    await t.api('post', `/admin/billing/orders/${o.invoiceId}/decide`, { ...me(), body: { approve: true } }).expect(403);
    await t.api('post', `/admin/billing/orders/${o.invoiceId}/decide`, { ...root(), body: { approve: false, note: 'Not found' } }).expect(204);
    expect((await sub()).plan).toBe('FREE');
    const yes = () => t.api('post', `/admin/billing/orders/${o.invoiceId}/decide`, { ...root(), body: { approve: true } });
    expect((await Promise.all([yes(), yes()])).map((r) => r.status).sort()).toContain(204);
    expect(await wallet()).toEqual({ all: 20_500, plan: 20_000 });
    const end = new Date((await sub()).currentPeriodEnd!);
    await billing.sweep(new Date(end.getTime() - 4 * DAY)); await billing.sweep(new Date(end.getTime() - 4 * DAY));
    const open = (await get<InvoiceItem[]>('/billing/invoices')).filter((i) => i.status === 'OPEN');
    expect(open).toHaveLength(1);
    await t.api('post', `/admin/billing/orders/${open[0]!.id}/decide`, { ...root(), body: { approve: true } }).expect(204);
    expect((await get<InvoiceItem[]>('/billing/invoices'))[0]).toMatchObject({ status: 'PAID' });
    expect((await sub()).status).toBe('ACTIVE');
  });

  it('counts coupons only when somebody paid', async () => {
    await t.api('post', '/admin/billing/coupons', { ...root(), body: { code: 'pongal-25', percent: 25, maxUses: 1, endsOn: null } }).expect(201);
    await t.api('post', '/admin/billing/coupons', { ...root(), body: { code: 'PONGAL-25', percent: 10, maxUses: null, endsOn: null } }).expect(409);
    await t.api('post', '/admin/billing/coupons', { ...root(), body: { code: 'OLD-1', percent: 10, maxUses: null, endsOn: '2020-01-01' } }).expect(201);
    expect((await t.api('post', '/billing/coupon', { ...me(), body: { code: 'pongal-25' } }).expect(200)).body).toEqual({ percent: 25 });
    await t.api('post', '/billing/coupon', { ...me(), body: { code: 'OLD-1' } }).expect(409);
    const first = await buy({ coupon: 'PONGAL-25' }), second = await buy({ coupon: 'PONGAL-25' });
    expect(first.fields.amount).toBe('7425.00');
    const paid = await payPayhere(second);
    expect(await sub()).toMatchObject({ priceCents: 742_500, coupon: 'PONGAL-25' });
    await month(paid);
    expect((await get<InvoiceItem[]>('/billing/invoices'))[0]).toMatchObject({ totalCents: 742_500, listCents: 990_000 });
    expect((await t.api('post', '/billing/checkout', { ...me(), body: { kind: 'PLAN', plan: 'STARTER', currency: 'LKR', gateway: 'PAYHERE', coupon: 'PONGAL-25' } }).expect(409)).body.error.code).toBe('COUPON_INVALID');
  });

  it('allows one trial, for the workspace that gets free credits', async () => {
    expect((await sub()).canTry).toBe(true);
    await t.api('post', '/billing/trial', { ...me(), body: { plan: 'STARTER' } }).expect(409); // has none
    await t.api('post', '/billing/trial', { ...me(), body: { plan: 'PRO' } }).expect(204);
    expect(await sub()).toMatchObject({ plan: 'PRO', status: 'TRIAL', canTry: false });
    expect((await wallet()).all).toBe(1500);
    await billing.sweep(new Date(Date.now() + 8 * DAY));
    expect(await sub()).toMatchObject({ plan: 'FREE', status: 'ACTIVE' });
    await t.api('post', '/billing/trial', { ...me(), body: { plan: 'PRO' } }).expect(409);
    const { id: second } = (await t.api('post', '/organizations', { cookie: user.cookie, body: { name: 'Second' } }).expect(201)).body;
    await t.api('post', '/billing/trial', { cookie: user.cookie, org: second, body: { plan: 'PRO' } }).expect(409);
    await billing.sweep(new Date(Date.now() + 90 * DAY));
    expect((await t.prisma.creditWallet.findUniqueOrThrow({ where: { organizationId: second } })).balance).toBe(0n); // free credits are for one workspace
  });

  it('lets administrators give a plan and correct credits', async () => {
    const until1 = new Date(Date.now() + 40 * DAY).toISOString().slice(0, 10);
    await t.api('post', `/admin/billing/workspaces/${user.org}/plan`, { ...root(), body: { plan: 'BUSINESS', until: until1 } }).expect(204);
    expect(await sub()).toMatchObject({ plan: 'BUSINESS', gateway: 'GIFT' });
    await billing.sweep(new Date(new Date((await sub()).currentPeriodEnd!).getTime() + 1000));
    expect(await sub()).toMatchObject({ plan: 'BUSINESS' });
    await billing.sweep(new Date(Date.now() + 70 * DAY));
    expect(await sub()).toMatchObject({ plan: 'FREE' });
    const before = (await wallet()).all;
    await t.api('post', `/admin/billing/workspaces/${user.org}/credits`, { ...root(), body: { credits: 250, reason: 'Sorry for the outage' } }).expect(204);
    await t.api('post', `/admin/billing/workspaces/${user.org}/credits`, { ...root(), body: { credits: -1_000_000, reason: 'All of it' } }).expect(204);
    expect((await wallet()).all).toBe(0);
    expect(before).toBeGreaterThan(0);
    const last = await t.prisma.creditTransaction.findFirstOrThrow({ where: { organizationId: user.org }, orderBy: { createdAt: 'desc' } });
    expect(last).toMatchObject({ type: 'ADMIN_ADJUSTMENT', metadata: { reason: 'All of it', by: admin.userId } });
  });
});

describe('rules', () => {
  it('only lets owners buy, and keeps workspaces apart', async () => {
    await t.api('put', '/billing/profile', { ...me(), body: PROFILE }).expect(204);
    const o = await payPayhere(await buy({})), [i] = await get<InvoiceItem[]>('/billing/invoices');
    const colleague = await t.join(user, 'ADMIN', 'Bcolleague'), outsider = await t.signUp('Boutsider');
    const theirs = { cookie: colleague.cookie, org: user.org };
    expect((await sub(theirs)).plan).toBe('PRO');
    for (const [m, p] of [['post', '/billing/cancel'], ['get', '/billing/invoices'], ['get', `/billing/invoices/${i!.id}`], ['get', '/billing/profile']] as const) await t.api(m, p, theirs).expect(403);
    await t.api('get', `/billing/invoices/${i!.id}`, { cookie: outsider.cookie, org: outsider.org }).expect(404);
    await t.api('get', '/billing/invoices', { cookie: outsider.cookie, org: user.org }).expect(403);
    expect((await t.api('post', '/billing/checkout', { cookie: outsider.cookie, org: outsider.org, body: { kind: 'PLAN', plan: 'PRO', currency: 'LKR', gateway: 'PAYHERE' } }).expect(409)).body.error.code).toBe('PROFILE_MISSING');
    // Not even the API's own database role may write these tables, and a numbered invoice is final for everyone.
    await expect(withTenant(t.prisma, user.org, (tx) => tx.payment.updateMany({ data: { amountCents: 1 } }))).rejects.toThrow(/permission denied/);
    await expect(t.prisma.invoice.update({ where: { id: i!.id }, data: { totalCents: 1 } })).rejects.toThrow(/cannot be changed/);
    await expect(t.prisma.invoice.delete({ where: { id: i!.id } })).rejects.toThrow();
    expect(o.id).toBeTruthy();
    expect((await t.api('delete', '/admin/billing/settings/payhere', root()).expect(409)).body.error.code).toBe('PAYMENT_CLOSED');
  });

  it('numbers invoices without a gap, also when many are paid at once', async () => {
    const people = await Promise.all([1, 2, 3, 4, 5].map(() => t.signUp('Bmany')));
    const orders = await Promise.all(people.map(async (p) => { const who = { cookie: p.cookie, org: p.org }; await t.api('put', '/billing/profile', { ...who, body: PROFILE }).expect(204); return buy({}, who); }));
    await Promise.all(orders.map((o) => note(payhereNote(o.fields, { payment_id: `P${++n}`, subscription_id: `S${n}`, message_type: 'AUTHORIZATION_SUCCESS' }))));
    await events();
    const numbers = (await t.prisma.invoice.findMany({ where: { number: { not: null } } })).map((i) => Number(i.number!.slice(9))).sort((a, b) => a - b);
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
  });

  it('holds a plan to its limits, but not the people who run the platform', async () => {
    const modelId = (await t.prisma.aiModel.findFirstOrThrow({ where: { externalId: 'google/test-flash' } })).id, body = { name: 'A', config: { instructions: 'x', modelId } };
    await t.api('post', '/agents', { ...me(), body }).expect(201);
    expect((await t.api('post', '/agents', { ...me(), body }).expect(409)).body.error).toMatchObject({ code: 'PLAN_LIMIT', details: { limit: 1 } });
    for (let i = 0; i < 2; i++) await t.api('post', '/agents', { cookie: admin.cookie, org: admin.org, body }).expect(201);
    await t.api('post', '/billing/trial', { ...me(), body: { plan: 'PRO' } }).expect(204);
    await t.api('post', '/agents', { ...me(), body }).expect(201);
  });

  it('spends the credits of the plan first', async () => {
    const c = new CreditsService();
    await t.api('post', `/admin/billing/workspaces/${user.org}/credits`, { ...root(), body: { credits: 100, reason: 'x' } }).expect(204);
    await withTenant(t.prisma, user.org, async (tx) => { const r = await c.reserve(tx, user.org, { amount: 550_000n, module: 'chat', idempotencyKey: 'k' }); await c.settle(tx, user.org, r.id, 550_000n); });
    expect(await wallet()).toEqual({ all: 50, plan: 0 });
  });

  it('reports usage and income', async () => {
    await t.prisma.usageRecord.create({ data: { organizationId: user.org, userId: user.userId, module: 'chat', provider: 'OPENROUTER', model: 'a/b', status: 'COMPLETE', inputTokens: 1, outputTokens: 1, costUsd: '0.01', millicredits: 12_000n, durationMs: 1, requestId: 'x' } });
    const u = await get<UsageReport>('/billing/usage?days=30');
    expect(u.days).toHaveLength(30);
    expect(u.days.at(-1)!.credits).toBe(12);
    expect(u).toMatchObject({ byModule: [{ module: 'chat', credits: 12, requests: 1 }], byProvider: [{ provider: 'OPENROUTER', credits: 12 }] });
    const a = await get<AdminBilling>('/admin/billing', root());
    expect(a.months).toHaveLength(7);
    expect(a.months.at(-1)!.LKR + a.months.at(-2)!.LKR).toBeGreaterThan(0);
    expect(a.recurring.LKR).toBeGreaterThan(0);
    expect((await get<{ name: string }[]>(`/admin/billing/workspaces?q=${encodeURIComponent(user.email)}`, root()))).toHaveLength(1);
  });
});
