import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { MILLICREDITS, pageSchema, usageSchema, type CreditTransactionItem, type Page, type PlanItem, type UsageByModel } from '@omniai/shared';
import type { z } from 'zod';
import { Ctx, RequirePermission, type OrgContext } from '../../common/context.js';
import { ZodPipe } from '../../common/http.js';
import { Database } from '../../common/infra.module.js';
import { CreditsService } from '@omniai/database';

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(private readonly db: Database, private readonly credits: CreditsService) {}

  @Get('plans')
  async plans(): Promise<PlanItem[]> {
    const plans = await this.db.system.plan.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } });
    return plans.map((p) => ({
      key: p.key, priceLkrCents: p.priceLkrCents, priceUsdCents: p.priceUsdCents,
      monthlyCredits: Number(p.monthlyMillicredits) / MILLICREDITS, maxMembers: p.maxMembers,
    }));
  }

  @Get('subscription')
  @RequirePermission('billing.read')
  subscription(@Ctx() ctx: OrgContext) {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const sub = await tx.subscription.findUnique({ where: { organizationId: ctx.org.id }, include: { plan: true } });
      return sub && { plan: sub.plan.key, status: sub.status, currentPeriodStart: sub.currentPeriodStart, currentPeriodEnd: sub.currentPeriodEnd };
    });
  }

  @Get('credits')
  @RequirePermission('billing.read')
  creditsBalance(@Ctx() ctx: OrgContext) {
    return this.db.tenant(ctx.org.id, (tx) => this.credits.balance(tx, ctx.org.id));
  }

  @Get('transactions')
  @RequirePermission('billing.read')
  transactions(@Ctx() ctx: OrgContext, @Query(new ZodPipe(pageSchema)) page: z.output<typeof pageSchema>): Promise<Page<CreditTransactionItem>> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const rows = await tx.creditTransaction.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.limit + 1,
        ...(page.cursor && { cursor: { id: page.cursor }, skip: 1 }),
      });
      const items = rows.slice(0, page.limit).map((r) => ({
        id: r.id, type: r.type, amount: Number(r.amount) / MILLICREDITS, balanceAfter: Number(r.balanceAfter) / MILLICREDITS,
        module: r.module, createdAt: r.createdAt.toISOString(),
      }));
      return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
    });
  }

  @Get('usage')
  @RequirePermission('billing.read')
  usage(@Ctx() ctx: OrgContext, @Query(new ZodPipe(usageSchema)) { days }: z.output<typeof usageSchema>): Promise<UsageByModel[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const rows = await tx.usageRecord.groupBy({
        by: ['model'], where: { createdAt: { gt: new Date(Date.now() - days * 86_400_000) }, status: { not: 'FAILED' } },
        _count: true, _sum: { inputTokens: true, outputTokens: true, millicredits: true }, orderBy: { _sum: { millicredits: 'desc' } },
      });
      return rows.map((r) => ({ model: r.model, requests: r._count, inputTokens: r._sum.inputTokens ?? 0, outputTokens: r._sum.outputTokens ?? 0, credits: Number(r._sum.millicredits ?? 0) / MILLICREDITS }));
    });
  }
}
