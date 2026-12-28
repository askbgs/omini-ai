import { Injectable } from '@nestjs/common';
import type { Tx } from '@omniai/database';
import type { OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';

type Limit = 'maxAgents' | 'maxWorkflows' | 'maxWhatsapp';

/** What the plan of a workspace allows. Checked when something is added; what exists stays when a plan gets smaller. */
@Injectable()
export class PlansService {
  /** People who run the platform are not held back by plans, so they can try everything in their own workspace. */
  private free = (ctx: OrgContext) => ctx.user.platformRole === 'ADMIN';

  async assertRoom(tx: Tx, ctx: OrgContext, limit: Limit, used: number) {
    if (this.free(ctx)) return;
    const max = (await tx.subscription.findUniqueOrThrow({ where: { organizationId: ctx.org.id }, include: { plan: true } })).plan[limit];
    if (max !== null && used >= max) throw new AppError(409, 'PLAN_LIMIT', { limit: max });
  }
  async assertVideo(tx: Tx, ctx: OrgContext) {
    if (!this.free(ctx) && !(await tx.subscription.findUniqueOrThrow({ where: { organizationId: ctx.org.id }, include: { plan: true } })).plan.video) throw new AppError(409, 'PLAN_VIDEO');
  }
}
