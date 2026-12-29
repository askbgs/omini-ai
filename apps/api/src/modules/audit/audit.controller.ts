import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { auditFilterSchema, auditListSchema } from '@omniai/shared';
import type { z } from 'zod';
import { Ctx, PlatformAdmin, RateLimit, RequirePermission, type AuthedContext, type OrgContext } from '../../common/context.js';
import { ZodPipe } from '../../common/http.js';
import { Database } from '../../common/infra.module.js';
import { AuditReader } from './audit-reader.service.js';
import { AuditService } from './audit.service.js';

type List = z.output<typeof auditListSchema>;
type Filter = z.output<typeof auditFilterSchema>;

@ApiTags('audit')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('audit')
export class AuditController {
  constructor(private readonly reader: AuditReader, private readonly audit: AuditService, private readonly db: Database) {}
  @Get() @RequirePermission('audit.read') list(@Ctx() ctx: OrgContext, @Query(new ZodPipe(auditListSchema)) q: List) { return this.reader.ofWorkspace(ctx, q, { cursor: q.cursor }); }
  /** The newest 10,000 entries that match, as a spreadsheet. */
  @Get('export') @RequirePermission('audit.read') @RateLimit(10, 600) @Header('content-type', 'text/csv; charset=utf-8')
  async export(@Ctx() ctx: OrgContext, @Query(new ZodPipe(auditFilterSchema)) q: Filter) {
    const { items } = await this.reader.ofWorkspace(ctx, q, 'all');
    await this.db.tenant(ctx.org.id, (tx) => this.audit.record(tx, ctx, 'org.activity_exported', ctx.org.id));
    return this.reader.csv(items);
  }
}

@ApiTags('admin')
@PlatformAdmin('view')
@Controller('admin/audit')
export class AdminAuditController {
  constructor(private readonly reader: AuditReader, private readonly audit: AuditService, private readonly db: Database) {}
  @Get() list(@Query(new ZodPipe(auditListSchema)) q: List) { return this.reader.ofPlatform(q, { cursor: q.cursor }); }
  @Get('export') @PlatformAdmin('users') @RateLimit(10, 600) @Header('content-type', 'text/csv; charset=utf-8')
  async export(@Ctx() ctx: AuthedContext, @Query(new ZodPipe(auditFilterSchema)) q: Filter) {
    const { items } = await this.reader.ofPlatform(q, 'all');
    await this.audit.record(this.db.system, ctx, 'admin.activity_exported', null);
    return this.reader.csv(items);
  }
}
