import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, type RawBodyRequest } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { CreditsService } from '@omniai/database';
import { billingProfileSchema, checkoutSchema, claimSchema, MILLICREDITS, pageSchema, quoteSchema, trialSchema, usageSchema, type CreditTransactionItem, type Page, type PublicPrices, type UsageReport } from '@omniai/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import { Ctx, Public, RateLimit, RequirePermission, type OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { Database } from '../../common/infra.module.js';
import { BillingService } from './billing.service.js';
import { BillingSettings } from './settings.service.js';

const Id = () => Param('id', ParseUUIDPipe);
type Out<S extends z.ZodType> = z.output<S>;

/** Called by the gateways, not by browsers. Nothing is believed without their signature. */
@ApiTags('billing')
@Public()
@Controller('billing/webhooks')
export class BillingWebhookController {
  constructor(private readonly billing: BillingService, private readonly settings: BillingSettings) {}

  @Post('payhere') @HttpCode(200) @RateLimit(600, 60)
  async payhere(@Body() body: Record<string, unknown>) {
    if (!(await this.settings.payhere())?.verify(body ?? {})) throw new AppError(401, 'TOKEN_INVALID');
    void this.billing.work(await this.billing.receive('PAYHERE', body)); // stored; the clock looks after it if this process dies
    return { ok: true };
  }
  @Post('stripe') @HttpCode(200) @RateLimit(600, 60)
  async stripe(@Req() req: RawBodyRequest<Request>) {
    const header = req.headers['stripe-signature'];
    if (!req.rawBody || typeof header !== 'string' || !(await this.settings.stripe())?.verify(req.rawBody, header)) throw new AppError(401, 'TOKEN_INVALID');
    void this.billing.work(await this.billing.receive('STRIPE', req.body as Record<string, unknown>));
    return { ok: true };
  }
  @Post('paddle') @HttpCode(200) @RateLimit(600, 60)
  async paddle(@Req() req: RawBodyRequest<Request>) {
    const header = req.headers['paddle-signature'];
    if (!req.rawBody || typeof header !== 'string' || !(await this.settings.paddle())?.verify(req.rawBody, header)) throw new AppError(401, 'TOKEN_INVALID');
    void this.billing.work(await this.billing.receive('PADDLE', req.body as Record<string, unknown>));
    return { ok: true };
  }
}

/** The page on which Paddle's window opens. Paddle also sends people there from its emails, so nobody has to be signed in. */
@ApiTags('billing')
@Public()
@Controller('billing/paddle')
export class PaddlePageController {
  constructor(private readonly settings: BillingSettings) {}
  @Get() @RateLimit(60, 60) page() { return this.settings.paddlePage(); }
}

@ApiTags('billing')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('billing')
export class BillingController {
  constructor(private readonly db: Database, private readonly credits: CreditsService, private readonly billing: BillingService, private readonly settings: BillingSettings) {}

  @Get('plans') plans() { return this.billing.plans(); }
  @Get('packs') packs() { return this.billing.packs(); }
  @Get('ways') ways(@Ctx() ctx: OrgContext) { return this.settings.ways(ctx.user); }
  @Get('subscription') @RequirePermission('billing.read') subscription(@Ctx() ctx: OrgContext) { return this.billing.subscription(ctx); }
  @Get('credits') @RequirePermission('billing.read') balance(@Ctx() ctx: OrgContext) { return this.db.tenant(ctx.org.id, (tx) => this.credits.balance(tx, ctx.org.id)); }

  // --- Buying: owners only ---

  @Get('profile') @RequirePermission('billing.manage') async profile(@Ctx() ctx: OrgContext) { return { profile: await this.billing.profile(ctx) }; }
  @Put('profile') @HttpCode(204) @RequirePermission('billing.manage') @DocBody(billingProfileSchema)
  saveProfile(@Ctx() ctx: OrgContext, @Body(new ZodPipe(billingProfileSchema)) body: Out<typeof billingProfileSchema>) { return this.billing.saveProfile(ctx, body); }
  @Post('coupon') @HttpCode(200) @RequirePermission('billing.manage') @RateLimit(20, 600) @DocBody(quoteSchema)
  coupon(@Body(new ZodPipe(quoteSchema)) { code }: Out<typeof quoteSchema>) { return this.billing.quote(code); }
  /** Makes an order and says how the browser goes on: to PayHere, Stripe or Paddle, or with bank details. Nothing is active before the money is confirmed. */
  @Post('checkout') @HttpCode(200) @RequirePermission('billing.manage') @RateLimit(20, 600) @DocBody(checkoutSchema)
  checkout(@Ctx() ctx: OrgContext, @Body(new ZodPipe(checkoutSchema)) body: Out<typeof checkoutSchema>) { return this.billing.checkout(ctx, body); }
  @Post('trial') @HttpCode(204) @RequirePermission('billing.manage') @RateLimit(10, 600) @DocBody(trialSchema)
  trial(@Ctx() ctx: OrgContext, @Body(new ZodPipe(trialSchema)) { plan }: Out<typeof trialSchema>) { return this.billing.trial(ctx, plan); }
  @Post('cancel') @HttpCode(204) @RequirePermission('billing.manage') cancel(@Ctx() ctx: OrgContext) { return this.billing.cancel(ctx); }
  @Post('portal') @HttpCode(200) @RequirePermission('billing.manage') @RateLimit(20, 600) portal(@Ctx() ctx: OrgContext) { return this.billing.portal(ctx); }

  @Get('invoices') @RequirePermission('billing.manage') invoices(@Ctx() ctx: OrgContext) { return this.billing.invoices(ctx); }
  @Get('invoices/:id') @RequirePermission('billing.manage') invoice(@Ctx() ctx: OrgContext, @Id() id: string) { return this.billing.invoice(ctx, id); }
  /** After coming back from a gateway: asks there if its message has not arrived yet. */
  @Post('invoices/:id/refresh') @HttpCode(200) @RequirePermission('billing.manage') @RateLimit(120, 600) refresh(@Ctx() ctx: OrgContext, @Id() id: string) { return this.billing.refresh(ctx, id); }
  @Patch('invoices/:id/claim') @HttpCode(204) @RequirePermission('billing.manage') @RateLimit(20, 600) @DocBody(claimSchema)
  claim(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(claimSchema)) { note }: Out<typeof claimSchema>) { return this.billing.claim(ctx, id, note); }
  @Post('invoices/:id/withdraw') @HttpCode(204) @RequirePermission('billing.manage') withdraw(@Ctx() ctx: OrgContext, @Id() id: string) { return this.billing.withdraw(ctx, id); }

  // --- Credits ---

  @Get('transactions') @RequirePermission('billing.read')
  transactions(@Ctx() ctx: OrgContext, @Query(new ZodPipe(pageSchema)) page: Out<typeof pageSchema>): Promise<Page<CreditTransactionItem>> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const rows = await tx.creditTransaction.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: page.limit + 1, ...(page.cursor && { cursor: { id: page.cursor }, skip: 1 }) });
      const items = rows.slice(0, page.limit).map((r) => ({ id: r.id, type: r.type, amount: Number(r.amount) / MILLICREDITS, balanceAfter: Number(r.balanceAfter) / MILLICREDITS, module: r.module, createdAt: r.createdAt.toISOString() }));
      return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
    });
  }
  @Get('usage') @RequirePermission('billing.read')
  usage(@Ctx() ctx: OrgContext, @Query(new ZodPipe(usageSchema)) { days }: Out<typeof usageSchema>): Promise<UsageReport> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const where = { createdAt: { gt: new Date(Date.now() - days * 86_400_000) }, status: { not: 'FAILED' as const } }, sum = { _count: true, _sum: { inputTokens: true, outputTokens: true, millicredits: true }, orderBy: { _sum: { millicredits: 'desc' as const } } } as const;
      const [models, modules, providers, daily] = await Promise.all([
        tx.usageRecord.groupBy({ by: ['model'], where, ...sum }), tx.usageRecord.groupBy({ by: ['module'], where, ...sum }), tx.usageRecord.groupBy({ by: ['provider'], where, ...sum }),
        tx.$queryRaw<{ date: string; m: bigint }[]>`SELECT to_char(d, 'YYYY-MM-DD') AS date, coalesce(u.m, 0) AS m FROM generate_series((now() AT TIME ZONE 'Asia/Colombo')::date - ${days - 1}::int, (now() AT TIME ZONE 'Asia/Colombo')::date, '1 day') d
          LEFT JOIN (SELECT (created_at AT TIME ZONE 'Asia/Colombo')::date AS day, sum(millicredits)::bigint AS m FROM usage_records WHERE created_at >= ((now() AT TIME ZONE 'Asia/Colombo')::date - ${days - 1}::int)::timestamp AT TIME ZONE 'Asia/Colombo' AND status <> 'FAILED' GROUP BY 1) u ON u.day = d::date ORDER BY d`,
      ]);
      const of = (m: bigint | null) => Number(m ?? 0) / MILLICREDITS;
      return {
        byModel: models.map((r) => ({ model: r.model, requests: r._count, inputTokens: r._sum.inputTokens ?? 0, outputTokens: r._sum.outputTokens ?? 0, credits: of(r._sum.millicredits) })), byModule: modules.map((r) => ({ module: r.module, requests: r._count, credits: of(r._sum.millicredits) })),
        byProvider: providers.map((r) => ({ provider: r.provider, credits: of(r._sum.millicredits) })), days: daily.map((d) => ({ date: d.date, credits: of(d.m) })),
      };
    });
  }
}

/** For the page with prices, which visitors read before they have an account. */
@ApiTags('billing')
@Public()
@Controller('billing/prices')
export class PricesController {
  constructor(private readonly billing: BillingService, private readonly settings: BillingSettings) {}
  @Get() async prices(): Promise<PublicPrices> {
    const [plans, packs, ways] = await Promise.all([this.billing.plans(), this.billing.packs(), this.settings.ways({ platformRole: 'USER' })]);
    return { plans, packs, payable: { LKR: ways.LKR.length > 0, USD: ways.USD.length > 0 } };
  }
}
