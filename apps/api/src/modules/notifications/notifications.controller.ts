import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { NotificationItem } from '@omniai/shared';
import { Ctx, type AuthedContext } from '../../common/context.js';
import { Database } from '../../common/infra.module.js';

@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly db: Database) {}

  @Get()
  async list(@Ctx() ctx: AuthedContext): Promise<{ items: NotificationItem[]; unread: number }> {
    const where = { userId: ctx.user.id };
    const [rows, unread] = await Promise.all([
      this.db.system.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: 20 }),
      this.db.system.notification.count({ where: { ...where, readAt: null } }),
    ]);
    return {
      unread,
      items: rows.map((n) => ({
        id: n.id, type: n.type, params: n.params as Record<string, string>, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString(),
      })),
    };
  }

  @Post('read-all')
  @HttpCode(204)
  async readAll(@Ctx() ctx: AuthedContext) {
    await this.db.system.notification.updateMany({ where: { userId: ctx.user.id, readAt: null }, data: { readAt: new Date() } });
  }
}
