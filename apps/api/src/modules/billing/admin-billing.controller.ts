import { Body, Controller, Delete, Get, HttpCode, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CreditsService, type Invoice, type Payment, type Plan, type Prisma } from '@omniai/database';
import {
  adjustSchema, bankSchema, couponSchema, couponUpdateSchema, decisionSchema, giftSchema, MILLICREDITS, packSchema, paddleSchema, payhereSchema, paymentListSchema, PLAN_KEYS, planSchema, reference, refundSchema, sellerSchema, stripeSchema, workspaceSearchSchema,
  type AdminBilling, type AdminPayment, type AdminWorkspace, type Currency, type PlanKey,
} from '@omniai/shared';
import { z } from 'zod';
import { Ctx, PlatformAdmin, RateLimit, type AuthedContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { Database } from '../../common/infra.module.js';
import { AiService } from '../ai/ai.service.js';
import { AuditService } from '../audit/audit.service.js';
import { BillingService, credits, planItem } from './billing.service.js';
import { asAppError, BillingSettings } from './settings.service.js';

const Id = () => Param('id', ParseUUIDPipe);
type Out<S extends z.ZodType> = z.output<S>;
const milli = (c: number) => BigInt(Math.round(c * MILLICREDITS));
const settleSchema = z.object({ note: z.string().trim().min(1, 'required').max(200, 'tooLong') });

@ApiTags('admin')
@PlatformAdmin('billing')
@Controller('admin/billing')
export class AdminBillingController {
  constructor(private readonly db: Database, private readonly billing: BillingService, private readonly settings: BillingSettings, private readonly credits: CreditsService, private readonly audit: AuditService, private readonly ai: AiService) {}

  @Get()
  async overview(): Promise<AdminBilling> {
    const db = this.db.system;
    const [months, running, waiting, reviews, events, cancellations, ai, plans, packs, coupons] = await Promise.all([
      db.$queryRaw<{ month: string; lkr: bigint; usd: bigint }[]>`SELECT to_char(m, 'YYYY-MM') AS month, COALESCE(sum(p.amount_cents) FILTER (WHERE p.currency = 'LKR'), 0)::bigint AS lkr, COALESCE(sum(p.amount_cents) FILTER (WHERE p.currency = 'USD'), 0)::bigint AS usd
        FROM generate_series(date_trunc('month', now() AT TIME ZONE 'Asia/Colombo') - interval '6 months', date_trunc('month', now() AT TIME ZONE 'Asia/Colombo'), '1 month') m
        LEFT JOIN payments p ON date_trunc('month', p.paid_at AT TIME ZONE 'Asia/Colombo') = m AND p.status = 'SUCCEEDED' GROUP BY m ORDER BY m`,
      db.subscription.groupBy({ by: ['currency'], where: { gateway: { in: ['PAYHERE', 'STRIPE', 'PADDLE', 'MANUAL'] }, status: { in: ['ACTIVE', 'PAST_DUE'] } }, _sum: { priceCents: true }, _count: true }),
      db.invoice.count({ where: { gateway: 'MANUAL', status: 'OPEN', claimedAt: { not: null } } }), db.payment.count({ where: { status: { in: ['REVIEW', 'CHARGEBACK'] } } }), db.billingEvent.count({ where: { processedAt: null, attempts: { gte: 3 } } }), db.gatewayCancellation.count({ where: { doneAt: null, attempts: { gte: 2 } } }),
      this.ai.settings(), db.plan.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { subscriptions: true } } } }), db.creditPack.findMany({ orderBy: { millicredits: 'asc' } }), db.coupon.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    const month = (c: Currency) => running.find((r) => r.currency === c)?._sum.priceCents ?? 0;
    return {
      months: months.map((m) => ({ month: m.month, LKR: Number(m.lkr), USD: Number(m.usd) })), recurring: { LKR: month('LKR'), USD: month('USD') }, paying: running.reduce((n, r) => n + r._count, 0), waiting, problems: reviews + events + cancellations, creditsPerUsd: ai.creditsPerUsd, marginPercent: ai.marginPercent,
      plans: plans.map((p) => ({ ...planItem(p), isActive: p.isActive, workspaces: p._count.subscriptions })), packs: packs.map((p) => ({ id: p.id, credits: credits(p.millicredits), priceLkrCents: p.priceLkrCents, priceUsdCents: p.priceUsdCents, isActive: p.isActive })),
      coupons: coupons.map((c) => ({ id: c.id, code: c.code, percent: c.percent, maxUses: c.maxUses, uses: c.uses, endsAt: c.endsAt?.toISOString() ?? null, isActive: c.isActive })),
    };
  }

  // --- What is sold ---

  /** Running agreements keep their price. Credits and limits change for everyone at once or with their next month. */
  @Put('plans/:key') @HttpCode(204) @DocBody(planSchema)
  async plan(@Ctx() ctx: AuthedContext, @Param('key', new ParseEnumPipe(Object.fromEntries(PLAN_KEYS.map((k) => [k, k])))) key: PlanKey, @Body(new ZodPipe(planSchema)) { monthlyCredits, trialCredits, ...p }: Out<typeof planSchema>) {
    if (key === 'FREE' && (p.priceLkrCents !== null || p.priceUsdCents !== null || !p.isActive)) throw new AppError(400, 'VALIDATION_FAILED');
    const free = key === 'FREE' ? { priceLkrCents: 0, priceUsdCents: 0, trialDays: 0 } : {};
    await this.db.system.$transaction(async (tx) => {
      await tx.plan.update({ where: { key }, data: { ...p, ...free, monthlyMillicredits: milli(monthlyCredits), trialMillicredits: milli(trialCredits) } });
      await this.audit.record(tx, ctx, 'admin.plan_changed', null, { plan: key, change: JSON.stringify({ monthlyCredits, ...p }) });
    });
  }
  @Post('packs') @DocBody(packSchema)
  addPack(@Body(new ZodPipe(packSchema)) { credits: c, ...p }: Out<typeof packSchema>) { return this.db.system.creditPack.create({ data: { ...p, millicredits: milli(c) }, select: { id: true } }); }
  @Put('packs/:id') @HttpCode(204) @DocBody(packSchema)
  async pack(@Id() id: string, @Body(new ZodPipe(packSchema)) { credits: c, ...p }: Out<typeof packSchema>) { found(await this.db.system.creditPack.updateMany({ where: { id }, data: { ...p, millicredits: milli(c) } })); }
  @Delete('packs/:id') @HttpCode(204) async removePack(@Id() id: string) { found(await this.db.system.creditPack.deleteMany({ where: { id } })); }
  @Post('coupons') @DocBody(couponSchema)
  async addCoupon(@Body(new ZodPipe(couponSchema)) { endsOn, ...c }: Out<typeof couponSchema>) {
    if (await this.db.system.coupon.count({ where: { code: c.code } })) throw new AppError(409, 'VALIDATION_FAILED', [{ field: 'code', message: 'taken' }]);
    return this.db.system.coupon.create({ data: { ...c, endsAt: endsOn ? new Date(`${endsOn}T23:59:59+05:30`) : null }, select: { id: true } });
  }
  @Patch('coupons/:id') @HttpCode(204) @DocBody(couponUpdateSchema)
  async coupon(@Id() id: string, @Body(new ZodPipe(couponUpdateSchema)) data: Out<typeof couponUpdateSchema>) { found(await this.db.system.coupon.updateMany({ where: { id }, data })); }

  // --- Payments ---

  @Get('payments')
  async payments(@Query(new ZodPipe(paymentListSchema)) { filter, q, cursor }: Out<typeof paymentListSchema>): Promise<{ items: AdminPayment[]; nextCursor: string | null; issues: { what: string; error: string; at: string }[] }> {
    const db = this.db.system, include = { organization: true, plan: true } as const, words: Prisma.InvoiceWhereInput = q ? { OR: [{ number: { contains: q, mode: 'insensitive' } }, { organization: { name: { contains: q, mode: 'insensitive' } } }] } : {};
    const orders = cursor || filter === 'problems' ? [] : await db.invoice.findMany({ where: { gateway: 'MANUAL', status: 'OPEN', claimedAt: { not: null }, ...words }, include, orderBy: { claimedAt: 'asc' }, take: 100 });
    const rows = filter === 'waiting' ? [] : await db.payment.findMany({
      where: { ...(filter === 'problems' && { status: { in: ['REVIEW', 'CHARGEBACK', 'FAILED'] } }), ...(q && { OR: [{ gatewayPaymentId: q }, { organization: { name: { contains: q, mode: 'insensitive' } } }, { invoice: { number: { contains: q, mode: 'insensitive' } } }] }) },
      include: { organization: true, invoice: { include: { plan: true } } }, orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], take: 51, ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    });
    const [events, cancellations] = filter !== 'problems' ? [[], []] : await Promise.all([db.billingEvent.findMany({ where: { processedAt: null, attempts: { gte: 3 } }, take: 50 }), db.gatewayCancellation.findMany({ where: { doneAt: null, attempts: { gte: 2 } }, take: 50 })]);
    const what = (i: (Invoice & { plan: Plan | null }) | null) => (!i ? '' : i.kind === 'PLAN' ? i.plan!.key : `${credits(i.millicredits)}`);
    return {
      items: [
        ...orders.map((i): AdminPayment => ({ id: i.id, invoiceId: i.id, type: 'order', workspace: i.organization.name, number: null, reference: reference(i.id), gateway: 'MANUAL', status: 'WAITING', currency: i.currency as Currency, amountCents: i.totalCents, what: what(i), note: i.claimNote ?? '', at: i.claimedAt!.toISOString(), canRefund: false, refundAsked: false })),
        ...rows.slice(0, 50).map((p): AdminPayment => ({ id: p.id, invoiceId: p.invoiceId, type: 'payment', workspace: p.organization.name, number: p.invoice?.number ?? null, reference: p.gatewayPaymentId, gateway: p.gateway, status: p.status, currency: p.currency as Currency, amountCents: p.amountCents, what: what(p.invoice), note: p.note, at: p.paidAt.toISOString(), canRefund: (p.status === 'SUCCEEDED' || p.status === 'REVIEW') && !p.refundAskedAt, refundAsked: !!p.refundAskedAt })),
      ],
      nextCursor: rows.length > 50 ? rows[49]!.id : null,
      issues: [...events.map((e) => ({ what: `${e.gateway} webhook`, error: e.error ?? '', at: e.createdAt.toISOString() })), ...cancellations.map((c) => ({ what: `${c.gateway} ${c.gatewaySubscriptionId}`, error: c.error ?? '', at: c.createdAt.toISOString() }))],
    };
  }
  /** Says whether a bank transfer has really arrived. */
  @Post('orders/:id/decide') @HttpCode(204) @DocBody(decisionSchema)
  async decide(@Ctx() ctx: AuthedContext, @Id() id: string, @Body(new ZodPipe(decisionSchema)) { approve, note }: Out<typeof decisionSchema>) {
    const i = await this.db.system.invoice.findFirst({ where: { id, gateway: 'MANUAL', status: 'OPEN' } });
    if (!i) throw new AppError(409, 'PAYMENT_CLOSED');
    if (approve) return this.billing.paid({ gateway: 'MANUAL', decidedById: ctx.user.id, note: note || i.claimNote || '', payment: { paymentId: reference(i.id), invoiceId: i.id, subscriptionId: null, customerId: null, amountCents: i.totalCents, currency: i.currency, method: 'bank', paidAt: new Date() } });
    await this.db.system.invoice.updateMany({ where: { id, status: 'OPEN' }, data: { claimedAt: null, claimNote: note || null } });
    await this.db.system.notification.createMany({ data: i.createdById ? [{ userId: i.createdById, type: 'billing.notFound', params: { reference: reference(i.id), href: `/billing/invoices/${i.id}` } }] : [] });
  }
  @Post('payments/:id/refund') @HttpCode(204) @RateLimit(30, 600) @DocBody(refundSchema)
  async refund(@Ctx() ctx: AuthedContext, @Id() id: string, @Body(new ZodPipe(refundSchema)) { reason, takeCredits, outside }: Out<typeof refundSchema>) {
    const p = await this.payment(id);
    if (!['SUCCEEDED', 'REVIEW'].includes(p.status) || p.refundAskedAt) throw new AppError(409, 'PAYMENT_CLOSED');
    if (!outside && p.gateway !== 'MANUAL') {
      const gateway = p.gateway === 'STRIPE' ? await this.settings.stripe() : p.gateway === 'PADDLE' ? await this.settings.paddle() : await this.settings.payhere();
      if (!gateway) throw new AppError(409, 'GATEWAY_NOT_READY'); // without its keys no money goes back
      if ((await gateway.refund(p.gatewayPaymentId, reason).catch(asAppError)) === 'waiting') return this.billing.refundAsked(p, takeCredits, reason, ctx);
    }
    await this.billing.returned(p.gateway as 'PAYHERE', p.gatewayPaymentId, 'REFUNDED', { takeCredits, note: reason, ctx });
  }
  /** A payment that did not fit was looked at, and the money is kept. */
  @Post('payments/:id/settle') @HttpCode(204) @DocBody(settleSchema)
  async settle(@Ctx() ctx: AuthedContext, @Id() id: string, @Body(new ZodPipe(settleSchema)) { note }: Out<typeof settleSchema>) {
    found(await this.db.system.payment.updateMany({ where: { id, status: { in: ['REVIEW', 'CHARGEBACK'] } }, data: { status: 'SUCCEEDED', note, decidedById: ctx.user.id } }));
  }
  private async payment(id: string): Promise<Payment> { const p = await this.db.system.payment.findUnique({ where: { id } }); if (!p) throw new AppError(404, 'NOT_FOUND'); return p; }

  // --- Workspaces ---

  @Get('workspaces') @PlatformAdmin('view')
  async workspaces(@Query(new ZodPipe(workspaceSearchSchema)) { q }: Out<typeof workspaceSearchSchema>): Promise<AdminWorkspace[]> {
    const rows = await this.db.system.organization.findMany({
      where: { deletedAt: null, ...(q && { OR: [{ name: { contains: q, mode: 'insensitive' } }, { members: { some: { user: { email: { contains: q, mode: 'insensitive' } } } } }] }) }, orderBy: { createdAt: 'desc' }, take: 50,
      include: { subscription: { include: { plan: true } }, wallet: true, members: { where: { role: { key: 'OWNER' } }, include: { user: true }, take: 1, orderBy: { createdAt: 'asc' } }, _count: { select: { members: true } } },
    });
    return rows.map((o) => ({ id: o.id, name: o.name, owner: o.members[0]?.user.email ?? '', plan: o.subscription!.plan.key as PlanKey, status: o.subscription!.status, gateway: o.subscription!.gateway, periodEnd: o.subscription!.currentPeriodEnd?.toISOString() ?? null, credits: credits(o.wallet!.balance - o.wallet!.reserved), members: o._count.members, suspended: o.suspendedAt !== null }));
  }
  @Post('workspaces/:id/plan') @HttpCode(204) @DocBody(giftSchema)
  gift(@Ctx() ctx: AuthedContext, @Id() id: string, @Body(new ZodPipe(giftSchema)) { plan, until }: Out<typeof giftSchema>) { return this.billing.gift(ctx, id, plan, until ? new Date(`${until}T23:59:59+05:30`) : null); }
  @Post('workspaces/:id/credits') @HttpCode(204) @DocBody(adjustSchema)
  async adjust(@Ctx() ctx: AuthedContext, @Id() id: string, @Body(new ZodPipe(adjustSchema)) { credits: c, reason }: Out<typeof adjustSchema>) {
    await this.db.system.$transaction(async (tx) => {
      if (!(await tx.organization.count({ where: { id } }))) throw new AppError(404, 'NOT_FOUND');
      const key = `admin:${ctx.requestId}`, by = { reason, by: ctx.user.id };
      if (c > 0) await this.credits.grant(tx, id, milli(c), 'ADMIN_ADJUSTMENT', key, { metadata: by }); else await this.credits.take(tx, id, milli(-c), 'ADMIN_ADJUSTMENT', key, by);
      await this.audit.record(tx, ctx, 'credits.adjusted', id, { credits: String(c), reason });
    });
  }

  // --- Seller and gateways ---

  @Get('settings') gateways() { return this.settings.overview(); }
  @Put('settings') @HttpCode(204) @DocBody(sellerSchema) seller(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(sellerSchema)) body: Out<typeof sellerSchema>) { return this.settings.saveSeller(ctx, body); }
  @Put('settings/bank') @HttpCode(204) @DocBody(bankSchema) bank(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(bankSchema)) body: Out<typeof bankSchema>) { return this.settings.saveBank(ctx, body); }
  /** Tried out at PayHere before it is saved. */
  @Put('settings/payhere') @HttpCode(204) @RateLimit(20, 600) @DocBody(payhereSchema) payhere(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(payhereSchema)) body: Out<typeof payhereSchema>) { return this.settings.savePayhere(ctx, body); }
  /** Also tells Stripe where to report payments, so nothing has to be set up there by hand. */
  @Put('settings/stripe') @HttpCode(204) @RateLimit(20, 600) @DocBody(stripeSchema) stripe(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(stripeSchema)) body: Out<typeof stripeSchema>) { return this.settings.saveStripe(ctx, body); }
  @Put('settings/paddle') @HttpCode(204) @RateLimit(20, 600) @DocBody(paddleSchema) paddle(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(paddleSchema)) body: Out<typeof paddleSchema>) { return this.settings.savePaddle(ctx, body); }
  @Delete('settings/:gateway') @HttpCode(204) removeGateway(@Ctx() ctx: AuthedContext, @Param('gateway', new ParseEnumPipe({ payhere: 'payhere', stripe: 'stripe', paddle: 'paddle' })) gateway: 'payhere' | 'stripe' | 'paddle') { return this.settings.remove(ctx, gateway); }
}
const found = ({ count }: { count: number }) => { if (!count) throw new AppError(404, 'NOT_FOUND'); };
