import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { DashboardResponse } from '@omniai/shared';
import { Ctx, RequirePermission, type OrgContext } from '../../common/context.js';
import { Database } from '../../common/infra.module.js';
import { CreditsService } from '@omniai/database';

@ApiTags('dashboard')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly db: Database, private readonly credits: CreditsService) {}

  /** Sections the caller's role may not see come back as null. */
  @Get()
  @RequirePermission('org.read')
  overview(@Ctx() ctx: OrgContext): Promise<DashboardResponse> {
    const can = (p: (typeof ctx.org.permissions)[number]) => ctx.org.permissions.includes(p);
    return this.db.tenant(ctx.org.id, async (tx) => {
      const sub = await tx.subscription.findFirst({ include: { plan: true } });
      const members = await tx.organizationMember.count();
      const openInvitations = await tx.invitation.count({ where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } });
      const activity = can('audit.read') ? await tx.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 8 }) : null;
      return {
        plan: sub && { key: sub.plan.key, status: sub.status },
        credits: can('billing.read') ? await this.credits.balance(tx, ctx.org.id) : null,
        members: { count: members, limit: sub?.plan.maxMembers ?? members },
        openInvitations,
        activity: activity?.map((a) => ({
          id: a.id, action: a.action, actorName: a.actorName, metadata: a.metadata as Record<string, string>, createdAt: a.createdAt.toISOString(),
        })) ?? null,
      };
    });
  }
}
