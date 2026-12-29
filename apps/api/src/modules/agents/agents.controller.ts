import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiProduces, ApiTags } from '@nestjs/swagger';
import { agentSchema, agentUpdateSchema, decideSchema, executeAgentSchema, executionListSchema } from '@omniai/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { Ctx, OfFeature, RateLimit, RequirePermission, type OrgContext } from '../../common/context.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { stream } from '../../common/sse.js';
import { AgentRunner } from './agent-runner.js';
import { AgentsService } from './agents.service.js';

const Id = () => Param('id', ParseUUIDPipe);

@ApiTags('agents')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('agents.use')
@OfFeature('agents')
@Controller('agents')
export class AgentsController {
  constructor(private readonly agents: AgentsService, private readonly runner: AgentRunner) {}

  @Get()
  list(@Ctx() ctx: OrgContext) {
    return this.agents.list(ctx);
  }

  @Post()
  @DocBody(agentSchema)
  create(@Ctx() ctx: OrgContext, @Body(new ZodPipe(agentSchema)) body: z.output<typeof agentSchema>) {
    return this.agents.create(ctx, body);
  }

  @Get(':id')
  detail(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.agents.detail(ctx, id);
  }

  @Patch(':id')
  @HttpCode(204)
  @DocBody(agentUpdateSchema)
  update(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(agentUpdateSchema)) body: z.output<typeof agentUpdateSchema>) {
    return this.agents.update(ctx, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.agents.remove(ctx, id);
  }

  /** Replies with a stream of AgentRunEvent. Problems found before the run starts are normal JSON errors. */
  @Post(':id/execute')
  @RateLimit(60, 600)
  @ApiProduces('text/event-stream')
  @DocBody(executeAgentSchema)
  async execute(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(executeAgentSchema)) body: z.output<typeof executeAgentSchema>, @Res() res: Response) {
    await stream(res, await this.runner.start(ctx, id, body));
  }

  @Get(':id/executions')
  executions(@Ctx() ctx: OrgContext, @Id() id: string, @Query(new ZodPipe(executionListSchema)) { threadId }: z.output<typeof executionListSchema>) {
    return this.agents.executions(ctx, id, threadId);
  }

  @Get(':id/threads')
  threads(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.agents.threads(ctx, id);
  }

  @Get(':id/versions')
  versions(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.agents.versions(ctx, id);
  }

  @Post(':id/versions/:number/restore')
  @HttpCode(204)
  restore(@Ctx() ctx: OrgContext, @Id() id: string, @Param('number', ParseIntPipe) number: number) {
    return this.agents.restore(ctx, id, number);
  }

  @Get(':id/memories')
  memories(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.agents.memories(ctx, id);
  }

  @Delete(':id/memories/:memoryId')
  @HttpCode(204)
  forget(@Ctx() ctx: OrgContext, @Id() id: string, @Param('memoryId', ParseUUIDPipe) memoryId: string) {
    return this.agents.forget(ctx, id, memoryId);
  }
}

@ApiTags('agents')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('agents.use')
@OfFeature('agents')
@Controller('agent-executions')
export class AgentExecutionsController {
  constructor(private readonly runner: AgentRunner) {}

  /** Approves or declines the waiting actions, all in one call, and streams the rest of the run. */
  @Post(':id/decide')
  @RateLimit(60, 600)
  @ApiProduces('text/event-stream')
  @DocBody(decideSchema)
  async decide(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(decideSchema)) body: z.output<typeof decideSchema>, @Res() res: Response) {
    await stream(res, await this.runner.decide(ctx, id, body));
  }

  @Post(':id/stop')
  @HttpCode(204)
  stop(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.runner.stop(ctx, id);
  }
}
