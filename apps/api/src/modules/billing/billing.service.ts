import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CreditsService, Prisma, type Invoice, type Payment, type Plan, type Subscription, type Tx } from '@omniai/database';
import {
  addMonth, afterCoupon, MILLICREDITS, reference, taxInside, toWall, type BillingProfileInput, type CheckoutInput, type CheckoutStep, type Currency, type Gateway, type InvoiceDetail, type InvoiceItem, type Locale, type PackItem, type Party, type PlanItem, type PlanKey, type SubscriptionItem,
} from '@omniai/shared';
import type { EmailMessage, Env } from '@omniai/shared/server';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { OrgContext, RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV, LOGGER, REDIS } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { MailService } from '../mail/mail.service.js';
import { amountText, GatewayError, Paddle, PayHere, type Charge, type GatewayEvent } from './gateways.js';
import { asAppError, BillingSettings } from './settings.service.js';

const DAY = 86_400_000;
const SYSTEM: RequestContext = { requestId: 'billing', ip: 'billing', userAgent: null };
/** The ways to pay that report by themselves. */
type Online = 'PAYHERE' | 'STRIPE' | 'PADDLE';
type Sub = Subscription & { plan: Plan };
type Card = { gateway: Exclude<Gateway, 'GIFT'>; payment: Charge; decidedById?: string; note?: string };
/** Messages that go out when the database work is safely done. */
type After = (() => Promise<unknown>)[];

/**
 * Plans, credits and money. A gateway only reports payments; what they mean is decided here, in one transaction each, with the
 * subscription locked. Every payment is stored under the gateway's own number first, so nothing is ever counted twice.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly db: Database, private readonly credits: CreditsService, private readonly settings: BillingSettings, private readonly audit: AuditService, private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env, @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  // --- What a workspace sees ---

  async plans(): Promise<PlanItem[]> { return (await this.db.system.plan.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } })).map(planItem); }
  async packs(): Promise<PackItem[]> {
    return (await this.db.system.creditPack.findMany({ where: { isActive: true, OR: [{ priceLkrCents: { not: null } }, { priceUsdCents: { not: null } }] }, orderBy: { millicredits: 'asc' } })).map((p) => ({ id: p.id, credits: credits(p.millicredits), priceLkrCents: p.priceLkrCents, priceUsdCents: p.priceUsdCents }));
  }
  subscription(ctx: OrgContext): Promise<SubscriptionItem> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const s = await tx.subscription.findUniqueOrThrow({ where: { organizationId: ctx.org.id }, include: { plan: true } });
      const [members, agents, workflows, whatsapp] = await Promise.all([tx.organizationMember.count(), tx.agent.count({ where: { ownerId: null } }), tx.workflow.count({ where: { isActive: true } }), tx.whatsappConnection.count({ where: { status: { not: 'DISCONNECTED' } } })]);
      return {
        plan: s.plan.key as PlanKey, status: s.status, currentPeriodStart: s.currentPeriodStart.toISOString(), currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null, gateway: s.gateway, currency: s.currency as Currency | null, priceCents: s.priceCents, coupon: s.couponCode,
        canTry: canTry(s), usage: { members, agents, workflows, whatsapp },
      };
    });
  }
  async profile(ctx: OrgContext): Promise<BillingProfileInput | null> {
    const p = await this.db.tenant(ctx.org.id, (tx) => tx.billingProfile.findUnique({ where: { organizationId: ctx.org.id } }));
    return p && party(p);
  }
  async saveProfile(ctx: OrgContext, input: BillingProfileInput) {
    await this.db.tenant(ctx.org.id, (tx) => tx.billingProfile.upsert({ where: { organizationId: ctx.org.id }, create: { ...input, organizationId: ctx.org.id }, update: input }));
  }
  async invoices(ctx: OrgContext): Promise<InvoiceItem[]> {
    // Orders that were never paid only matter while a bank transfer is on its way.
    return (await this.db.tenant(ctx.org.id, (tx) => tx.invoice.findMany({ where: { OR: [{ status: { in: ['PAID', 'REFUNDED'] } }, { status: 'OPEN', gateway: 'MANUAL' }] }, include: { plan: true }, orderBy: { createdAt: 'desc' }, take: 100 }))).map(invoiceItem);
  }
  async invoice(ctx: OrgContext, id: string): Promise<InvoiceDetail> {
    const i = await this.db.tenant(ctx.org.id, (tx) => tx.invoice.findFirst({ where: { id }, include: { plan: true, payments: true } }));
    if (!i) throw new AppError(404, 'NOT_FOUND');
    return {
      ...invoiceItem(i), taxPercent: Number(i.taxPercent), taxCents: i.taxCents, buyer: i.buyer as unknown as Party, seller: i.seller as unknown as Party, periodStart: i.periodStart?.toISOString() ?? null, periodEnd: i.periodEnd?.toISOString() ?? null,
      bankDetails: i.gateway === 'MANUAL' && i.status === 'OPEN' ? (await this.settings.bank()).details : null, problem: i.payments.some((p) => p.status === 'REVIEW') ? 'GATEWAY_REFUSED' : null,
    };
  }
  async quote(code: string): Promise<{ percent: number }> { return { percent: (await this.coupon(this.db.system as unknown as Tx, code)).percent }; }
  private async coupon(tx: Tx, code: string) {
    const c = await tx.coupon.findUnique({ where: { code } });
    if (!c?.isActive || (c.endsAt && c.endsAt < new Date()) || (c.maxUses !== null && c.uses >= c.maxUses)) throw new AppError(409, 'COUPON_INVALID', [{ field: 'coupon', message: 'coupon' }]);
    return c;
  }

  // --- Buying ---

  async checkout(ctx: OrgContext, input: CheckoutInput): Promise<CheckoutStep> {
    const { currency, gateway } = input;
    await this.settings.assertWay(ctx.user, currency, gateway);
    const profile = await this.profile(ctx);
    if (!profile) throw new AppError(409, 'PROFILE_MISSING');
    const invoice = await this.db.system.$transaction(async (tx) => {
      const sub = await this.lock(tx, ctx.org.id);
      const what = input.kind === 'PLAN' ? await tx.plan.findFirst({ where: { key: input.plan, isActive: true } }) : await tx.creditPack.findFirst({ where: { id: input.packId, isActive: true } });
      const list = currency === 'LKR' ? what?.priceLkrCents : what?.priceUsdCents;
      if (!what || !list) throw new AppError(409, 'NOT_FOR_SALE');
      if (input.kind === 'PLAN' && sub.planId === what.id && sub.status === 'ACTIVE' && sub.gateway !== 'GIFT') throw new AppError(409, 'PLAN_UNCHANGED');
      return this.order(tx, { organizationId: ctx.org.id, userId: ctx.user.id, kind: input.kind, planId: input.kind === 'PLAN' ? what.id : null, millicredits: 'monthlyMillicredits' in what ? what.monthlyMillicredits : what.millicredits, currency, list, coupon: input.coupon, gateway, buyer: profile });
    });
    if (gateway === 'MANUAL') return { invoiceId: invoice.id, type: 'bank' };
    const back = `${this.env.APP_URL}/billing/invoices/${invoice.id}?paid=1`;
    const order = { id: invoice.id, title: `OmniAI ${input.kind === 'PLAN' ? title(input.plan) : `${credits(invoice.millicredits)} credits`}`, monthly: input.kind === 'PLAN', amountCents: invoice.totalCents, currency, buyer: profile, back, cancelled: `${this.env.APP_URL}/billing?cancelled=1` };
    if (gateway === 'PAYHERE') return { invoiceId: invoice.id, type: 'form', ...(await this.settings.payhere())!.form(order, this.settings.payhereUrl()) };
    if (gateway === 'PADDLE') {
      // The number is noted before the customer can pay: only this transaction pays this order.
      const transaction = await (await this.settings.paddle())!.checkout(order).catch(asAppError);
      await this.db.system.invoice.updateMany({ where: { id: invoice.id, status: 'OPEN' }, data: { gatewaySessionId: transaction } });
      return { invoiceId: invoice.id, type: 'redirect', url: `${this.env.APP_URL}/pay?_ptxn=${transaction}` };
    }
    const customer = (await this.db.system.subscription.findUnique({ where: { organizationId: ctx.org.id } }))?.gatewayCustomerId ?? null;
    const known = customer?.startsWith('ctm_') ? null : customer; // that one is Paddle's
    const { url, sessionId } = await (await this.settings.stripe())!.checkout(order, known).catch(asAppError);
    await this.db.system.invoice.updateMany({ where: { id: invoice.id, status: 'OPEN' }, data: { gatewaySessionId: sessionId } });
    return { invoiceId: invoice.id, type: 'redirect', url };
  }
  private async order(tx: Tx, o: { organizationId: string; userId: string | null; kind: 'PLAN' | 'CREDITS'; planId: string | null; millicredits: bigint; currency: Currency; list: number; coupon: string; gateway: Exclude<Gateway, 'GIFT'>; buyer: Party }): Promise<Invoice> {
    const percent = o.coupon ? (await this.coupon(tx, o.coupon)).percent : 0, { seller, taxPercent } = await this.seller(o.gateway), totalCents = afterCoupon(o.list, percent);
    return tx.invoice.create({ data: {
      organizationId: o.organizationId, createdById: o.userId, kind: o.kind, gateway: o.gateway, planId: o.planId, millicredits: o.millicredits, currency: o.currency, listCents: o.list, couponCode: o.coupon || null, totalCents, taxPercent, taxCents: taxInside(totalCents, taxPercent),
      buyer: o.buyer as unknown as Prisma.InputJsonValue, seller: seller as unknown as Prisma.InputJsonValue,
    } });
  }

  /** Paddle is the seller towards the customer and pays the tax, so none may stand on our paper. */
  private async seller(gateway: Gateway | null) { const s = await this.settings.seller(); return gateway === 'PADDLE' ? { ...s, taxPercent: 0 } : s; }

  /** The customer is back from the gateway. If its message is late, ask there. */
  async refresh(ctx: OrgContext, id: string): Promise<InvoiceDetail> {
    const i = await this.db.tenant(ctx.org.id, (tx) => tx.invoice.findFirst({ where: { id } }));
    if (!i) throw new AppError(404, 'NOT_FOUND');
    if (i.status === 'OPEN' && i.gateway !== 'MANUAL' && (await this.redis.set(`billing:ask:${id}`, '1', 'EX', 8, 'NX').catch(() => null))) {
      await this.ask(i).catch((e: unknown) => this.logger.warn({ requestId: ctx.requestId, invoice: id, err: (e as Error).message }, 'could not ask the gateway about an order'));
    }
    return this.invoice(ctx, id);
  }
  private async ask(i: Invoice) {
    if (i.gateway === 'STRIPE') { const e = i.gatewaySessionId && (await (await this.settings.stripe())?.sessionState(i.gatewaySessionId)); if (e) await this.apply('STRIPE', e); return; }
    if (i.gateway === 'PADDLE') { const e = i.gatewaySessionId && (await (await this.settings.paddle())?.state(i.gatewaySessionId)); if (e) await this.apply('PADDLE', e); return; }
    const payhere = await this.settings.payhere(), [found] = (await payhere?.find(i.id, null)) ?? [];
    if (!found) return;
    const subscriptionId = i.kind === 'PLAN' ? await payhere!.agreement(i.id) : null;
    // A plan whose agreement is unknown could never be cancelled, so PayHere's own message is waited for.
    if (i.kind === 'CREDITS' || subscriptionId) await this.apply('PAYHERE', { type: 'paid', ...found, subscriptionId });
  }

  async claim(ctx: OrgContext, id: string, note: string) {
    const { count } = await this.db.system.invoice.updateMany({ where: { id, organizationId: ctx.org.id, gateway: 'MANUAL', status: 'OPEN' }, data: { claimedAt: new Date(), claimNote: note } });
    if (!count) throw new AppError(409, 'PAYMENT_CLOSED');
    await this.tellAdmins('billing.claimed', { reference: reference(id), workspace: await this.workspace(ctx.org.id) });
  }
  async withdraw(ctx: OrgContext, id: string) {
    const { count } = await this.db.system.invoice.updateMany({ where: { id, organizationId: ctx.org.id, gateway: 'MANUAL', status: 'OPEN' }, data: { status: 'VOID' } });
    if (!count) throw new AppError(409, 'PAYMENT_CLOSED');
  }
  async trial(ctx: OrgContext, key: PlanKey) {
    await this.db.system.$transaction(async (tx) => {
      const sub = await this.lock(tx, ctx.org.id), plan = await tx.plan.findFirst({ where: { key, isActive: true, trialDays: { gt: 0 } } });
      if (!plan) throw new AppError(409, 'NOT_FOR_SALE');
      if (!canTry(sub)) throw new AppError(409, 'TRIAL_USED');
      const now = new Date();
      await tx.subscription.update({ where: { id: sub.id }, data: { ...NOTHING, planId: plan.id, status: 'TRIAL', trialUsedAt: now, currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + plan.trialDays * DAY) } });
      if (plan.trialMillicredits > 0n) await this.credits.grant(tx, ctx.org.id, plan.trialMillicredits, 'PROMOTIONAL_ALLOCATION', `trial:${sub.id}`, { plan: true });
      await this.audit.record(tx, ctx, 'billing.trial', ctx.org.id, { plan: title(key) });
    });
  }
  /** Nothing more is charged. The plan stays until the end of the month that is paid for. */
  async cancel(ctx: OrgContext) {
    await this.db.system.$transaction(async (tx) => {
      const sub = await this.lock(tx, ctx.org.id);
      if (sub.plan.key === 'FREE' || sub.status === 'CANCELLED' || sub.gateway === 'GIFT') throw new AppError(409, 'PAYMENT_CLOSED');
      await this.endAgreement(tx, sub);
      if (sub.status === 'ACTIVE') await tx.subscription.update({ where: { id: sub.id }, data: { status: 'CANCELLED' } }); else await this.toFree(tx, sub, new Date());
      await tx.invoice.updateMany({ where: { organizationId: ctx.org.id, status: 'OPEN', kind: 'PLAN', gateway: 'MANUAL', claimedAt: null }, data: { status: 'VOID' } });
      await this.audit.record(tx, ctx, 'billing.cancelled', ctx.org.id, { plan: title(sub.plan.key) });
    });
    await this.cancelAtGateways();
  }
  async portal(ctx: OrgContext): Promise<{ url: string }> {
    const s = await this.db.system.subscription.findUnique({ where: { organizationId: ctx.org.id } });
    if (s?.gateway === 'PADDLE' && s.gatewayCustomerId && s.gatewaySubscriptionId) { const paddle = await this.settings.paddle(); if (paddle) return { url: await paddle.portal(s.gatewayCustomerId, s.gatewaySubscriptionId).catch(asAppError) }; }
    const stripe = await this.settings.stripe();
    if (s?.gateway !== 'STRIPE' || !s.gatewayCustomerId || !stripe) throw new AppError(409, 'PAYMENT_CLOSED');
    return { url: await stripe.portal(s.gatewayCustomerId, `${this.env.APP_URL}/billing`).catch(asAppError) };
  }

  // --- What gateways report ---

  /** Written down before anything else. The answer to the gateway does not wait for the rest. */
  async receive(gateway: Online, payload: Record<string, unknown>): Promise<string> {
    const eventKey = gateway === 'STRIPE' ? String(payload.id) : gateway === 'PADDLE' ? String(payload.event_id) : createHash('sha256').update(JSON.stringify(Object.entries(payload).sort(([a], [b]) => a.localeCompare(b)))).digest('hex');
    // The number of a card is masked already, but there is no reason to keep it or the name on it.
    const kept = gateway === 'PADDLE' ? Paddle.slim(payload) : Object.fromEntries(Object.entries(payload).filter(([k]) => !k.startsWith('card_') && k !== 'md5sig'));
    await this.db.system.billingEvent.createMany({ data: [{ gateway, eventKey, payload: kept as Prisma.InputJsonValue }], skipDuplicates: true });
    return (await this.db.system.billingEvent.findUniqueOrThrow({ where: { gateway_eventKey: { gateway, eventKey } }, select: { id: true } })).id;
  }
  async work(eventId: string) {
    const e = await this.db.system.billingEvent.findUnique({ where: { id: eventId } });
    if (!e || e.processedAt) return;
    try {
      const payload = e.payload as Record<string, unknown>;
      const event = e.gateway === 'PAYHERE' ? PayHere.read(payload, e.createdAt) : e.gateway === 'PADDLE' ? Paddle.read(payload) : await (async () => { const stripe = await this.settings.stripe(); if (!stripe) throw new Error('Stripe is not set up'); return stripe.read(payload); })();
      await this.apply(e.gateway as Online, event);
      await this.db.system.billingEvent.update({ where: { id: e.id }, data: { processedAt: new Date(), error: null } });
    } catch (error) {
      this.logger.error({ event: e.id, gateway: e.gateway, err: (error as Error).message }, 'payment message could not be worked on');
      const { attempts } = await this.db.system.billingEvent.update({ where: { id: e.id }, data: { attempts: { increment: 1 }, error: (error as Error).message.slice(0, 500) } });
      if (attempts === 3) await this.tellAdmins('billing.problem', {});
    }
  }
  async apply(gateway: Online, event: GatewayEvent) {
    switch (event.type) {
      case 'paid': return this.paid({ gateway, payment: event });
      case 'failed': return this.failed(gateway, event);
      case 'ended': return this.ended(gateway, event.subscriptionId);
      case 'refundRefused': return this.refundRefused(gateway, event.paymentId);
      case 'refunded': case 'chargeback': return this.returned(gateway, event.paymentId, event.type === 'refunded' ? 'REFUNDED' : 'CHARGEBACK', { takeCredits: true });
    }
  }

  async paid({ gateway, payment: c, decidedById, note }: Card) {
    const after: After = [];
    await this.db.system.$transaction(async (tx) => {
      const order = c.invoiceId && UUID.test(c.invoiceId) ? await tx.invoice.findUnique({ where: { id: c.invoiceId } }) : null;
      const owner = order?.organizationId
        ?? (c.subscriptionId && ((await tx.subscription.findUnique({ where: { gateway_gatewaySubscriptionId: { gateway, gatewaySubscriptionId: c.subscriptionId } } })) ?? (await tx.payment.findFirst({ where: { gateway, gatewaySubscriptionId: c.subscriptionId } })))?.organizationId);
      if (!owner) throw new Error(`payment ${c.paymentId} fits no order`);
      const sub = await this.lock(tx, owner);
      const [payment] = await tx.payment.createManyAndReturn({ skipDuplicates: true, data: [{ organizationId: owner, invoiceId: order?.id, gateway, gatewayPaymentId: c.paymentId, gatewaySubscriptionId: c.subscriptionId, status: 'SUCCEEDED', currency: c.currency, amountCents: c.amountCents, method: c.method.slice(0, 40), note: note ?? '', decidedById, paidAt: c.paidAt }] });
      if (!payment) return;
      const running = !!c.subscriptionId && sub.gateway === gateway && sub.gatewaySubscriptionId === c.subscriptionId;
      // The order may have been read again while the lock was waited for.
      const fresh = order && (await tx.invoice.findUniqueOrThrow({ where: { id: order.id }, include: { plan: true } }));
      const review = async (why: string) => {
        await tx.payment.update({ where: { id: payment.id }, data: { status: 'REVIEW', note: why } });
        if (c.subscriptionId && !running) await this.toCancel(tx, owner, gateway, c.subscriptionId);
        after.push(() => this.tellAdmins('billing.problem', {}));
      };

      if (fresh && fresh.status !== 'PAID' && fresh.status !== 'REFUNDED') {
        // At Paddle the browser may name an order, so its number alone proves nothing.
        if (fresh.gateway !== gateway || (gateway === 'PADDLE' && fresh.gatewaySessionId !== c.paymentId)) return review('this payment belongs to another order');
        if (c.currency !== fresh.currency || c.amountCents !== fresh.totalCents) return review(`expected ${amountText(fresh.totalCents)} ${fresh.currency}`);
        if (fresh.couponCode) await tx.coupon.updateMany({ where: { code: fresh.couponCode }, data: { uses: { increment: 1 } } });
        if (fresh.kind === 'CREDITS') {
          const paid = await this.close(tx, fresh, payment, {});
          await this.credits.grant(tx, owner, fresh.millicredits, 'PURCHASE', `invoice:${fresh.id}`);
          after.push(() => this.receipt(paid));
          return;
        }
        const now = new Date(), renews = gateway === 'MANUAL' && sub.gateway === 'MANUAL' && sub.planId === fresh.planId && ['ACTIVE', 'PAST_DUE'].includes(sub.status);
        if (renews) { after.push(await this.renewPaid(tx, sub, fresh, payment, now)); return; }
        // A new plan begins today. What is left of the old one's credits stays, except from a trial.
        await this.endAgreement(tx, sub);
        if (sub.status === 'TRIAL') await this.credits.take(tx, owner, 'PLAN', 'EXPIRATION', `trial-end:${sub.id}`); else await this.credits.keepPlanCredits(tx, owner);
        const end = addMonth(now, now.getUTCDate());
        await tx.subscription.update({ where: { id: sub.id }, data: { ...NOTHING, planId: fresh.planId!, status: 'ACTIVE', gateway, gatewaySubscriptionId: c.subscriptionId, gatewayCustomerId: c.customerId ?? sub.gatewayCustomerId, currency: c.currency, priceCents: c.amountCents, couponCode: fresh.couponCode, currentPeriodStart: now, currentPeriodEnd: end, anchorDay: now.getUTCDate() } });
        const paid = await this.close(tx, fresh, payment, { periodStart: now, periodEnd: end });
        await this.credits.grant(tx, owner, fresh.millicredits, 'SUBSCRIPTION_ALLOCATION', `invoice:${fresh.id}`, { plan: true });
        await this.audit.record(tx, SYSTEM, 'billing.started', owner, { plan: title(fresh.plan!.key) });
        after.push(() => this.receipt(paid));
        return;
      }
      if (running) {
        if (c.currency !== sub.currency || c.amountCents !== sub.priceCents) return review(`expected ${amountText(sub.priceCents ?? 0)} ${sub.currency}`);
        const invoice = await tx.invoice.create({ data: { ...(await this.again(tx, sub)), gateway } });
        await tx.payment.update({ where: { id: payment.id }, data: { invoiceId: invoice.id } });
        after.push(await this.renewPaid(tx, sub, invoice, payment, c.paidAt));
        return;
      }
      // Paid twice, or by an agreement that was replaced. The money is noted, and a person decides.
      await review(fresh ? 'this order was paid already' : 'from an agreement that has ended');
    }, { timeout: 30_000 });
    for (const f of after) await f().catch((e: Error) => this.logger.error({ err: e.message }, 'billing message not sent'));
    await this.cancelAtGateways();
  }

  /** The next month of the same plan at the agreed price. */
  private async again(tx: Tx, sub: Sub): Promise<Prisma.InvoiceUncheckedCreateInput & { gateway: 'MANUAL' }> {
    const [{ seller, taxPercent }, profile, before] = [await this.seller(sub.gateway), await tx.billingProfile.findUnique({ where: { organizationId: sub.organizationId } }), await tx.invoice.findFirst({ where: { organizationId: sub.organizationId, kind: 'PLAN', planId: sub.planId, status: 'PAID' }, orderBy: { createdAt: 'desc' } })];
    const total = sub.priceCents!;
    return {
      organizationId: sub.organizationId, kind: 'PLAN', gateway: 'MANUAL', planId: sub.planId, millicredits: sub.plan.monthlyMillicredits, currency: sub.currency!, listCents: before?.listCents ?? total, couponCode: sub.couponCode, totalCents: total, taxPercent, taxCents: taxInside(total, taxPercent),
      buyer: (profile ? party(profile) : before!.buyer) as unknown as Prisma.InputJsonValue, seller: seller as unknown as Prisma.InputJsonValue,
    };
  }
  private async renewPaid(tx: Tx, sub: Sub, invoice: Invoice, payment: Payment, at: Date): Promise<() => Promise<unknown>> {
    // Paid early or a few days late, the day stays the same. After a long gap the month begins when it was paid.
    const due = sub.currentPeriodEnd!, start = at.getTime() - due.getTime() < 15 * DAY ? due : at, end = addMonth(start, sub.anchorDay ?? start.getUTCDate());
    await this.credits.take(tx, sub.organizationId, 'PLAN', 'EXPIRATION', `end:${invoice.id}`);
    await this.credits.grant(tx, sub.organizationId, invoice.millicredits, 'SUBSCRIPTION_ALLOCATION', `invoice:${invoice.id}`, { plan: true });
    // Somebody who cancelled while the charge was on its way keeps the cancellation, with one more month.
    await tx.subscription.update({ where: { id: sub.id }, data: { status: sub.status === 'CANCELLED' ? 'CANCELLED' : 'ACTIVE', currentPeriodStart: start, currentPeriodEnd: end, lastProblem: null } });
    const paid = await this.close(tx, invoice, payment, { periodStart: start, periodEnd: end });
    return () => this.receipt(paid);
  }
  /** Gives the order its number. From here on the database does not let anyone change it. */
  private async close(tx: Tx, i: Invoice, payment: Payment, period: { periodStart?: Date; periodEnd?: Date }): Promise<Invoice> {
    const year = Number(toWall(new Date(), 'Asia/Colombo').slice(0, 4));
    const [{ last }] = await tx.$queryRaw<[{ last: number }]>`INSERT INTO invoice_counters (year, last) VALUES (${year}, 1) ON CONFLICT (year) DO UPDATE SET last = invoice_counters.last + 1 RETURNING last`;
    return tx.invoice.update({ where: { id: i.id }, data: { ...period, status: 'PAID', number: `INV-${year}-${String(last).padStart(5, '0')}`, paidAt: payment.paidAt } });
  }

  private async failed(gateway: Online, e: Extract<GatewayEvent, { type: 'failed' }>) {
    const late = await this.db.system.$transaction(async (tx) => {
      const found = await tx.subscription.findUnique({ where: { gateway_gatewaySubscriptionId: { gateway, gatewaySubscriptionId: e.subscriptionId } } });
      if (!found) return null;
      const sub = await this.lock(tx, found.organizationId);
      if (e.paymentId) await tx.payment.createMany({ skipDuplicates: true, data: [{ organizationId: sub.organizationId, gateway, gatewayPaymentId: e.paymentId, gatewaySubscriptionId: e.subscriptionId, status: 'FAILED', currency: e.currency, amountCents: e.amountCents, note: e.reason.slice(0, 200), paidAt: new Date() }] });
      if (sub.gatewaySubscriptionId !== e.subscriptionId || sub.status !== 'ACTIVE') return null;
      return tx.subscription.update({ where: { id: sub.id }, data: { status: 'PAST_DUE', lastProblem: e.reason.slice(0, 200) }, include: { plan: true } });
    });
    if (late) await this.late(late);
  }
  /** The gateway stopped by itself, or somebody stopped it there. */
  private async ended(gateway: Online, subscriptionId: string) {
    const told = await this.db.system.$transaction(async (tx) => {
      const found = await tx.subscription.findUnique({ where: { gateway_gatewaySubscriptionId: { gateway, gatewaySubscriptionId: subscriptionId } } });
      if (!found) return null;
      const sub = await this.lock(tx, found.organizationId);
      if (sub.gatewaySubscriptionId !== subscriptionId) return null;
      if (sub.status === 'ACTIVE' && sub.currentPeriodEnd! > new Date()) { await tx.subscription.update({ where: { id: sub.id }, data: { status: 'CANCELLED' } }); return null; }
      if (sub.status !== 'PAST_DUE' && sub.status !== 'ACTIVE') return null;
      await this.toFree(tx, sub, new Date());
      return sub;
    });
    if (told) await this.tell(told.organizationId, 'billing.ended', { plan: title(told.plan.key) });
  }

  /** Money went back. What it bought goes back, too, as far as it is still there. */
  async returned(gateway: Exclude<Gateway, 'GIFT'>, gatewayPaymentId: string, status: 'REFUNDED' | 'CHARGEBACK', o: { takeCredits: boolean; note?: string; ctx?: RequestContext }) {
    const done = await this.db.system.$transaction(async (tx) => {
      const found = await tx.payment.findUnique({ where: { gateway_gatewayPaymentId: { gateway, gatewayPaymentId } } });
      if (!found) throw new Error(`refund of the unknown payment ${gatewayPaymentId}`);
      const sub = await this.lock(tx, found.organizationId), payment = await tx.payment.findUniqueOrThrow({ where: { id: found.id }, include: { invoice: true } });
      if (payment.status === 'REFUNDED' || payment.status === 'CHARGEBACK') return null;
      const take = payment.refundTakesCredits ?? o.takeCredits; // what the administrator chose when asking Paddle
      const counted = payment.status === 'SUCCEEDED', invoice = payment.invoice;
      await tx.payment.update({ where: { id: payment.id }, data: { status, refundedAt: new Date(), refundAskedAt: null, ...(o.note && { note: o.note }) } });
      if (counted && invoice?.status === 'PAID') {
        await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'REFUNDED' } });
        if (take) await this.credits.take(tx, sub.organizationId, invoice.millicredits, 'ADMIN_ADJUSTMENT', `refund:${payment.id}`, { reason: status });
        // The month that is running was paid with this money.
        if (invoice.kind === 'PLAN' && sub.planId === invoice.planId && sub.gateway === gateway && invoice.periodEnd?.getTime() === sub.currentPeriodEnd?.getTime()) { await this.endAgreement(tx, sub); await this.toFree(tx, sub, new Date(), take); }
      }
      await this.audit.record(tx, o.ctx ?? SYSTEM, status === 'REFUNDED' ? 'billing.refunded' : 'billing.chargeback', sub.organizationId, { number: invoice?.number ?? '', amount: `${amountText(payment.amountCents)} ${payment.currency}` });
      return { org: sub.organizationId, amount: `${amountText(payment.amountCents)} ${payment.currency}` };
    }, { timeout: 30_000 });
    if (!done) return;
    if (status === 'REFUNDED') await this.tell(done.org, 'billing.refunded', { amount: done.amount }); else await this.tellAdmins('billing.problem', {});
    await this.cancelAtGateways();
  }

  /** Paddle was asked and thinks about it. Until it agrees, the customer keeps what was bought. */
  async refundAsked(payment: Payment, takeCredits: boolean, note: string, ctx: RequestContext) {
    await this.db.system.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({ where: { id: payment.id, status: payment.status }, data: { refundAskedAt: new Date(), refundTakesCredits: takeCredits, note } });
      if (count) await this.audit.record(tx, ctx, 'billing.refund_asked', payment.organizationId, { amount: `${amountText(payment.amountCents)} ${payment.currency}` });
    });
  }
  private async refundRefused(gateway: Online, gatewayPaymentId: string) {
    const [p] = await this.db.system.payment.updateManyAndReturn({ where: { gateway, gatewayPaymentId, refundAskedAt: { not: null } }, data: { refundAskedAt: null, refundTakesCredits: null } });
    if (p) await this.tellAdmins('billing.refundRefused', { workspace: await this.workspace(p.organizationId), amount: `${amountText(p.amountCents)} ${p.currency}`, href: '/admin/payments' });
  }

  // --- Changing a subscription ---

  /** Everything that changes a workspace's plan or its payments waits here for its turn. */
  async lock(tx: Tx, organizationId: string): Promise<Sub> {
    await tx.$queryRaw`SELECT 1 FROM subscriptions WHERE organization_id = ${organizationId}::uuid FOR UPDATE`;
    return tx.subscription.findUniqueOrThrow({ where: { organizationId }, include: { plan: true } });
  }
  private toCancel(tx: Tx, organizationId: string, gateway: Gateway, gatewaySubscriptionId: string) { return tx.gatewayCancellation.createMany({ data: [{ organizationId, gateway, gatewaySubscriptionId }], skipDuplicates: true }); }
  /** Notes that the gateway has to stop charging. Done right after, and again until it works. */
  private async endAgreement(tx: Tx, sub: Sub) { if (sub.gateway && sub.gatewaySubscriptionId) await this.toCancel(tx, sub.organizationId, sub.gateway, sub.gatewaySubscriptionId); }
  async cancelAtGateways(all = false) {
    const open = await this.db.system.gatewayCancellation.findMany({ where: { doneAt: null, ...(!all && { attempts: 0 }) }, take: 50, orderBy: { createdAt: 'asc' } });
    for (const c of open) {
      try {
        const gateway = c.gateway === 'STRIPE' ? await this.settings.stripe() : c.gateway === 'PADDLE' ? await this.settings.paddle() : await this.settings.payhere();
        if (!gateway) throw new GatewayError('GATEWAY_KEY', 'not set up');
        await gateway.cancel(c.gatewaySubscriptionId);
        await this.db.system.gatewayCancellation.update({ where: { id: c.id }, data: { doneAt: new Date(), error: null } });
      } catch (error) {
        this.logger.error({ gateway: c.gateway, err: (error as Error).message }, 'agreement could not be cancelled at the gateway');
        const { attempts } = await this.db.system.gatewayCancellation.update({ where: { id: c.id }, data: { attempts: { increment: 1 }, error: (error as Error).message.slice(0, 300) } });
        if (attempts === 2) await this.tellAdmins('billing.notCancelled', { workspace: await this.workspace(c.organizationId) });
      }
    }
  }
  /** Back to the free plan, with its credits for the month that begins now. */
  async toFree(tx: Tx, sub: Sub, now: Date, give = true) {
    const free = await tx.plan.findUniqueOrThrow({ where: { key: 'FREE' } });
    await this.credits.take(tx, sub.organizationId, 'PLAN', 'EXPIRATION', `end:${sub.id}:${now.getTime()}`);
    await tx.subscription.update({ where: { id: sub.id }, data: { ...NOTHING, planId: free.id, status: 'ACTIVE', currentPeriodStart: now, currentPeriodEnd: addMonth(now, now.getUTCDate()), anchorDay: now.getUTCDate() } });
    if (give && free.monthlyMillicredits > 0n) await this.credits.grant(tx, sub.organizationId, free.monthlyMillicredits, 'SUBSCRIPTION_ALLOCATION', `free:${sub.id}:${now.getTime()}`, { plan: true });
  }
  /** The workspace is being deleted: nothing more is charged, and orders that nobody paid go. Paid invoices stay. */
  async closeWorkspace(organizationId: string) {
    await this.db.system.$transaction(async (tx) => {
      const sub = await this.lock(tx, organizationId), free = await tx.plan.findUniqueOrThrow({ where: { key: 'FREE' } });
      await this.endAgreement(tx, sub);
      await tx.subscription.update({ where: { id: sub.id }, data: { ...NOTHING, planId: free.id, status: 'CANCELLED', gatewayCustomerId: null, currentPeriodEnd: null } });
      await tx.invoice.deleteMany({ where: { organizationId, number: null, payments: { none: {} } } });
    });
    await this.cancelAtGateways();
  }
  async gift(ctx: RequestContext, organizationId: string, key: PlanKey, until: Date | null) {
    await this.db.system.$transaction(async (tx) => {
      const sub = await this.lock(tx, organizationId).catch(() => { throw new AppError(404, 'NOT_FOUND'); }), plan = await tx.plan.findUniqueOrThrow({ where: { key } }), now = new Date();
      await this.endAgreement(tx, sub);
      if (key === 'FREE') await this.toFree(tx, sub, now);
      else {
        await this.credits.take(tx, organizationId, 'PLAN', 'EXPIRATION', `end:${sub.id}:${now.getTime()}`);
        await tx.subscription.update({ where: { id: sub.id }, data: { ...NOTHING, planId: plan.id, status: 'ACTIVE', gateway: 'GIFT', giftUntil: until, currentPeriodStart: now, currentPeriodEnd: addMonth(now, now.getUTCDate()), anchorDay: now.getUTCDate() } });
        if (plan.monthlyMillicredits > 0n) await this.credits.grant(tx, organizationId, plan.monthlyMillicredits, 'SUBSCRIPTION_ALLOCATION', `gift:${sub.id}:${now.getTime()}`, { plan: true });
      }
      await this.audit.record(tx, ctx, 'billing.given', organizationId, { plan: title(key) });
    });
    await this.cancelAtGateways();
  }

  // --- What time brings ---

  /** Every few minutes. Each step looks again under the lock, so two processes never do the same thing twice. */
  async sweep(now = new Date()) {
    for (const e of await this.db.system.billingEvent.findMany({ where: { processedAt: null, attempts: { lt: 20 }, createdAt: { lt: new Date(now.getTime() - 60_000) } }, orderBy: { createdAt: 'asc' }, take: 100, select: { id: true } })) await this.work(e.id);
    await this.cancelAtGateways(true);
    const due = await this.db.system.subscription.findMany({ where: { currentPeriodEnd: { lte: now }, organization: { deletedAt: null } }, orderBy: { currentPeriodEnd: 'asc' }, take: 500, include: { plan: true } });
    for (const s of due) await this.turn(s, now).catch((e: Error) => this.logger.error({ organizationId: s.organizationId, err: e.message }, 'subscription could not be renewed'));
    await this.askForTransfers(now);
    await this.db.system.invoice.updateMany({ where: { status: 'OPEN', claimedAt: null, OR: [{ gateway: { not: 'MANUAL' }, createdAt: { lt: new Date(now.getTime() - 3 * DAY) } }, { gateway: 'MANUAL', createdAt: { lt: new Date(now.getTime() - 30 * DAY) } }] }, data: { status: 'VOID' } });
  }
  private async turn(seen: Sub, now: Date) {
    // A message may have been lost: look at the gateway before anybody is told that a payment is missing.
    if (seen.gatewaySubscriptionId && (seen.status === 'ACTIVE' || seen.status === 'PAST_DUE')) {
      if (now.getTime() - seen.currentPeriodEnd!.getTime() < 6 * 3_600_000) return;
      if (await this.redis.set(`billing:look:${seen.id}`, '1', 'EX', 6 * 3600, 'NX').catch(() => null)) await this.look(seen).catch((e: Error) => this.logger.warn({ organizationId: seen.organizationId, err: e.message }, 'could not look for payments at the gateway'));
    }
    const { graceDays } = await this.settings.seller();
    const news = await this.db.system.$transaction(async (tx): Promise<[string, Sub] | null> => {
      const s = await this.lock(tx, seen.organizationId), end = s.currentPeriodEnd;
      if (!end || end > now) return null;
      if (s.status === 'TRIAL' || s.status === 'CANCELLED' || (s.gateway === 'GIFT' && s.giftUntil && s.giftUntil <= now)) { await this.toFree(tx, s, now); return ['billing.ended', s]; }
      if (!s.gateway || s.gateway === 'GIFT') {
        // Nobody was there for months: the days are not made up for.
        const start = now.getTime() - end.getTime() < 28 * DAY ? end : now, next = addMonth(start, s.anchorDay ?? start.getUTCDate());
        await this.credits.take(tx, s.organizationId, 'PLAN', 'EXPIRATION', `end:${s.id}:${end.getTime()}`);
        if (s.plan.monthlyMillicredits > 0n) await this.credits.grant(tx, s.organizationId, s.plan.monthlyMillicredits, 'SUBSCRIPTION_ALLOCATION', `month:${s.id}:${end.getTime()}`, { plan: true });
        await tx.subscription.update({ where: { id: s.id }, data: { currentPeriodStart: start, currentPeriodEnd: next } });
        return null;
      }
      if (now.getTime() - end.getTime() > graceDays * DAY) { await this.endAgreement(tx, s); await this.toFree(tx, s, now); return ['billing.ended', s]; }
      if (s.status === 'PAST_DUE') return null;
      await tx.subscription.update({ where: { id: s.id }, data: { status: 'PAST_DUE' } });
      return ['late', s];
    }, { timeout: 30_000 });
    if (news?.[0] === 'late') await this.late(news[1]); else if (news) { await this.tell(news[1].organizationId, news[0], { plan: title(news[1].plan.key) }); await this.cancelAtGateways(); }
  }
  private async look(s: Sub) {
    if (s.gateway === 'STRIPE') { for (const c of (await (await this.settings.stripe())?.paidInvoices(s.gatewaySubscriptionId!)) ?? []) await this.paid({ gateway: 'STRIPE', payment: c }); return; }
    if (s.gateway === 'PADDLE') { for (const c of (await (await this.settings.paddle())?.paidMonths(s.gatewaySubscriptionId!)) ?? []) await this.paid({ gateway: 'PADDLE', payment: c }); return; }
    const first = await this.db.system.payment.findFirst({ where: { gateway: 'PAYHERE', gatewaySubscriptionId: s.gatewaySubscriptionId, invoiceId: { not: null } }, orderBy: { createdAt: 'asc' } });
    if (first) for (const c of (await (await this.settings.payhere())?.find(first.invoiceId!, s.gatewaySubscriptionId)) ?? []) await this.paid({ gateway: 'PAYHERE', payment: c });
  }
  /** Nobody is charged by themselves with a bank transfer, so the next month is announced five days before. */
  private async askForTransfers(now: Date) {
    const soon = await this.db.system.subscription.findMany({ where: { gateway: 'MANUAL', status: { in: ['ACTIVE', 'PAST_DUE'] }, currentPeriodEnd: { lte: new Date(now.getTime() + 5 * DAY) } }, include: { plan: true }, take: 500 });
    for (const s of soon) {
      const made = await this.db.system.$transaction(async (tx) => {
        const sub = await this.lock(tx, s.organizationId);
        if (sub.gateway !== 'MANUAL' || sub.currentPeriodEnd!.getTime() !== s.currentPeriodEnd!.getTime() || (await tx.invoice.count({ where: { organizationId: sub.organizationId, kind: 'PLAN', gateway: 'MANUAL', status: 'OPEN', createdAt: { gt: sub.currentPeriodStart } } }))) return null;
        return tx.invoice.create({ data: await this.again(tx, sub) });
      });
      if (made) await this.tell(s.organizationId, 'billing.renewal', { plan: title(s.plan.key), amount: `${amountText(made.totalCents)} ${made.currency}`, date: toWall(s.currentPeriodEnd!, 'Asia/Colombo').slice(0, 10), href: `/billing/invoices/${made.id}` }, 'billingRenewal');
    }
  }

  // --- Telling people ---

  private late(s: Sub) { return this.tell(s.organizationId, 'billing.late', { plan: title(s.plan.key), amount: `${amountText(s.priceCents ?? 0)} ${s.currency}` }, 'billingLate'); }
  private receipt(i: Invoice) { return this.tell(i.organizationId, 'billing.paid', { amount: `${amountText(i.totalCents)} ${i.currency}`, number: i.number!, href: `/billing/invoices/${i.id}` }, 'billingPaid'); }
  private async tell(organizationId: string, type: string, params: Record<string, string>, template?: 'billingPaid' | 'billingLate' | 'billingRenewal') {
    const people = await this.db.system.organizationMember.findMany({ where: { organizationId, user: { suspendedAt: null }, role: { permissions: { some: { permissionKey: 'billing.manage' } } } }, include: { user: true }, take: 20 }), full = { href: '/billing', ...params };
    await this.db.system.notification.createMany({ data: people.map(({ userId }) => ({ userId, type, params: full })) });
    if (template) for (const { user } of people) await this.mail.send({ to: user.email, locale: user.locale as Locale, template, vars: { plan: '', amount: '', number: '', date: '', ...params, url: `${this.env.APP_URL}${full.href}` } } as EmailMessage, `${template}-${user.id}-${createHash('sha256').update(JSON.stringify(params) + toWall(new Date(), 'UTC').slice(0, 10)).digest('hex').slice(0, 16)}`, 'billing');
  }
  private async tellAdmins(type: string, params: Record<string, string>) {
    const admins = await this.db.system.user.findMany({ where: { platformRole: 'ADMIN', suspendedAt: null }, select: { id: true }, take: 50 });
    await this.db.system.notification.createMany({ data: admins.map(({ id }) => ({ userId: id, type, params: { href: '/admin/billing', ...params } })) });
  }
  private async workspace(id: string) { return (await this.db.system.organization.findUnique({ where: { id }, select: { name: true } }))?.name ?? ''; }
}

/** What belongs to an agreement and has to go when another one takes its place. The customer at Stripe stays the same. */
const NOTHING = { gateway: null, gatewaySubscriptionId: null, currency: null, priceCents: null, couponCode: null, giftUntil: null, lastProblem: null };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const credits = (m: bigint) => Number(m) / MILLICREDITS;
export const title = (key: string) => key.charAt(0) + key.slice(1).toLowerCase();
/** Once for each workspace, and only where the free credits are renewed: further workspaces of the same person get neither. */
const canTry = (s: Sub) => s.plan.key === 'FREE' && !s.trialUsedAt && !!s.currentPeriodEnd;
const party = ({ name, email, phone, address, city, country, taxNumber }: Party): Party => ({ name, email, phone, address, city, country, taxNumber });
export const planItem = (p: Plan): PlanItem => ({
  key: p.key as PlanKey, priceLkrCents: p.priceLkrCents, priceUsdCents: p.priceUsdCents, monthlyCredits: credits(p.monthlyMillicredits), maxMembers: p.maxMembers, maxAgents: p.maxAgents, maxWorkflows: p.maxWorkflows, maxWhatsapp: p.maxWhatsapp, video: p.video, customRoles: p.customRoles, trialDays: p.trialDays, trialCredits: credits(p.trialMillicredits),
});
const invoiceItem = (i: Invoice & { plan: Plan | null }): InvoiceItem => ({
  id: i.id, number: i.number, reference: reference(i.id), kind: i.kind, status: i.status, gateway: i.gateway, plan: (i.plan?.key as PlanKey | undefined) ?? null, credits: credits(i.millicredits), currency: i.currency as Currency, listCents: i.listCents, coupon: i.couponCode, totalCents: i.totalCents,
  claimedAt: i.claimedAt?.toISOString() ?? null, createdAt: i.createdAt.toISOString(), paidAt: i.paidAt?.toISOString() ?? null,
});
