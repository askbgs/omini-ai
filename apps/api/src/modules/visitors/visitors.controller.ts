import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { agentShareSchema, visitorContactSchema, visitorListSchema, visitorMessageSchema } from '@omniai/shared';
import type { z } from 'zod';
import { Ctx, OfFeature, Public, RateLimit, RequirePermission, type OrgContext, type RequestContext } from '../../common/context.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { VisitorsService } from './visitors.service.js';

const Id = () => Param('id', ParseUUIDPipe), Chat = () => Param('chatId', ParseUUIDPipe);

/** Opening an agent to the world spends the credits of everybody, so using agents is not enough. */
@ApiTags('agents')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('agents.manage')
@OfFeature('agents')
@Controller('agents/:id/share')
export class AgentShareController {
  constructor(private readonly visitors: VisitorsService) {}
  @Get() state(@Ctx() ctx: OrgContext, @Id() id: string) { return this.visitors.state(ctx, id); }
  @Put() @HttpCode(204) @DocBody(agentShareSchema)
  save(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(agentShareSchema)) body: z.output<typeof agentShareSchema>) { return this.visitors.save(ctx, id, body); }
  @Get('chats') chats(@Ctx() ctx: OrgContext, @Id() id: string, @Query(new ZodPipe(visitorListSchema)) q: z.output<typeof visitorListSchema>) { return this.visitors.chats(ctx, id, q); }
  @Get('chats/:chatId') messages(@Ctx() ctx: OrgContext, @Id() id: string, @Chat() chatId: string) { return this.visitors.messages(ctx, id, chatId); }
  @Post('chats/:chatId/done') @HttpCode(204) done(@Ctx() ctx: OrgContext, @Id() id: string, @Chat() chatId: string) { return this.visitors.done(ctx, id, chatId); }
  @Delete('chats/:chatId') @HttpCode(204) remove(@Ctx() ctx: OrgContext, @Id() id: string, @Chat() chatId: string) { return this.visitors.remove(ctx, id, chatId); }
}

/** For strangers. No cookie counts here, not even one of somebody who is signed in. */
@ApiTags('public agents')
@Public()
@Controller('public/agents/:key')
export class PublicAgentsController {
  constructor(private readonly visitors: VisitorsService) {}
  /** Also asked by the web server for every visit, all from one address, so it is not counted. */
  @Get() open(@Param('key') key: string) { return this.visitors.open(key); }
  @Get('messages') @RateLimit(30, 600)
  history(@Param('key') key: string, @Headers('x-visitor') token?: string) { return this.visitors.history(key, token); }
  @Post('messages') @HttpCode(200) @RateLimit(20, 600) @DocBody(visitorMessageSchema)
  write(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body(new ZodPipe(visitorMessageSchema)) body: z.output<typeof visitorMessageSchema>) { return this.visitors.write(ctx, key, body); }
  @Post('contact') @HttpCode(200) @RateLimit(5, 600) @DocBody(visitorContactSchema)
  contact(@Param('key') key: string, @Body(new ZodPipe(visitorContactSchema)) body: z.output<typeof visitorContactSchema>) { return this.visitors.contact(key, body); }
}
