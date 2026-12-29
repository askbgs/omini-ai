import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { formSubmitSchema, workflowActiveSchema, workflowCreateSchema, workflowDecisionSchema, workflowExecuteSchema, workflowRunListSchema, workflowUpdateSchema } from '@omniai/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { Ctx, OfFeature, Public, RateLimit, RequirePermission, type OrgContext } from '../../common/context.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { WorkflowsService } from './workflows.service.js';

const Id = () => Param('id', ParseUUIDPipe);
type In<S extends z.ZodType> = z.output<S>;

/** For people and systems without an account. The long random part of the address is the only key, and all they can do is start this one workflow. */
@ApiTags('workflows')
@Public()
@Controller()
export class PublicWorkflowsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get('forms/:token')
  @RateLimit(60, 60)
  form(@Param('token') token: string) { return this.workflows.form(token); }

  @Post('forms/:token')
  @HttpCode(204)
  @RateLimit(6, 600)
  @DocBody(formSubmitSchema)
  submit(@Param('token') token: string, @Body(new ZodPipe(formSubmitSchema)) body: In<typeof formSubmitSchema>) { return this.workflows.submit(token, body); }

  /** Answers at once. The workflow runs afterwards. */
  @Post('hooks/:token')
  @HttpCode(202)
  @RateLimit(60, 60)
  webhook(@Param('token') token: string, @Body() body: unknown, @Query() query: Record<string, unknown>) { return this.workflows.webhook(token, { body: body ?? {}, query }); }

  @Get('workflow-files/:id')
  @RateLimit(60, 60)
  async file(@Id() id: string, @Res() res: Response) { res.redirect(302, await this.workflows.file(id)); }
}

@ApiTags('workflows')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('workflows.use')
@OfFeature('workflows')
@Controller('workflow-runs')
export class WorkflowRunsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get()
  list(@Ctx() ctx: OrgContext, @Query(new ZodPipe(workflowRunListSchema)) query: In<typeof workflowRunListSchema>) { return this.workflows.runs(ctx, query); }

  @Get(':id')
  get(@Ctx() ctx: OrgContext, @Id() id: string) { return this.workflows.run(ctx, id); }

  @Post(':id/stop')
  @HttpCode(204)
  stop(@Ctx() ctx: OrgContext, @Id() id: string) { return this.workflows.stop(ctx, id); }

  @Post(':id/retry')
  @HttpCode(204)
  @RateLimit(30, 300)
  retry(@Ctx() ctx: OrgContext, @Id() id: string) { return this.workflows.retry(ctx, id); }

  @Post(':id/steps/:stepId/decision')
  @HttpCode(204)
  @DocBody(workflowDecisionSchema)
  decide(@Ctx() ctx: OrgContext, @Id() id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body(new ZodPipe(workflowDecisionSchema)) body: In<typeof workflowDecisionSchema>) { return this.workflows.decide(ctx, id, stepId, body.approve); }
}

@ApiTags('workflows')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('workflows.use')
@OfFeature('workflows')
@Controller('workflows')
export class WorkflowsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get()
  list(@Ctx() ctx: OrgContext) { return this.workflows.list(ctx); }

  @Post()
  @RequirePermission('workflows.manage')
  @DocBody(workflowCreateSchema)
  create(@Ctx() ctx: OrgContext, @Body(new ZodPipe(workflowCreateSchema)) body: In<typeof workflowCreateSchema>) { return this.workflows.create(ctx, body); }

  @Get(':id')
  get(@Ctx() ctx: OrgContext, @Id() id: string) { return this.workflows.get(ctx, id); }

  @Patch(':id')
  @RequirePermission('workflows.manage')
  @DocBody(workflowUpdateSchema)
  update(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(workflowUpdateSchema)) body: In<typeof workflowUpdateSchema>) { return this.workflows.update(ctx, id, body); }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('workflows.manage')
  remove(@Ctx() ctx: OrgContext, @Id() id: string) { return this.workflows.remove(ctx, id); }

  /** Refused with a list of what is missing, if it could not run. */
  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermission('workflows.manage')
  publish(@Ctx() ctx: OrgContext, @Id() id: string) { return this.workflows.publish(ctx, id); }

  @Post(':id/active')
  @HttpCode(204)
  @RequirePermission('workflows.manage')
  @DocBody(workflowActiveSchema)
  active(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(workflowActiveSchema)) body: In<typeof workflowActiveSchema>) { return this.workflows.setActive(ctx, id, body.active); }

  @Post(':id/new-address')
  @HttpCode(200)
  @RequirePermission('workflows.manage')
  newAddress(@Ctx() ctx: OrgContext, @Id() id: string) { return this.workflows.newAddress(ctx, id); }

  @Post(':id/execute')
  @RateLimit(60, 300)
  @DocBody(workflowExecuteSchema)
  execute(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(workflowExecuteSchema)) body: In<typeof workflowExecuteSchema>) { return this.workflows.execute(ctx, id, body); }
}
