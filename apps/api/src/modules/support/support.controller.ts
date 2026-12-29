import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ticketListSchema, ticketMessageSchema, ticketSchema } from '@omniai/shared';
import type { z } from 'zod';
import { Ctx, PlatformAdmin, RateLimit, type AuthedContext } from '../../common/context.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { SupportService } from './support.service.js';

const Id = () => Param('id', ParseUUIDPipe);
type Message = z.output<typeof ticketMessageSchema>;

@ApiTags('support')
@Controller('support/tickets')
export class SupportController {
  constructor(private readonly support: SupportService) {}
  @Get() list(@Ctx() ctx: AuthedContext) { return this.support.mine(ctx); }
  @Post() @RateLimit(10, 3600) @DocBody(ticketSchema) open(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(ticketSchema)) body: z.output<typeof ticketSchema>) { return this.support.open(ctx, body); }
  @Get(':id') read(@Ctx() ctx: AuthedContext, @Id() id: string) { return this.support.read(ctx, id, false); }
  @Post(':id/messages') @HttpCode(204) @RateLimit(30, 3600) @DocBody(ticketMessageSchema) write(@Ctx() ctx: AuthedContext, @Id() id: string, @Body(new ZodPipe(ticketMessageSchema)) { body }: Message) { return this.support.write(ctx, id, body, false); }
  @Post(':id/close') @HttpCode(204) close(@Ctx() ctx: AuthedContext, @Id() id: string) { return this.support.close(ctx, id, false); }
}

@ApiTags('admin')
@PlatformAdmin('support')
@Controller('admin/support')
export class AdminSupportController {
  constructor(private readonly support: SupportService) {}
  @Get() list(@Query(new ZodPipe(ticketListSchema)) q: z.output<typeof ticketListSchema>) { return this.support.all(q.status, q.cursor); }
  @Get(':id') read(@Ctx() ctx: AuthedContext, @Id() id: string) { return this.support.read(ctx, id, true); }
  @Post(':id/messages') @HttpCode(204) @DocBody(ticketMessageSchema) write(@Ctx() ctx: AuthedContext, @Id() id: string, @Body(new ZodPipe(ticketMessageSchema)) { body }: Message) { return this.support.write(ctx, id, body, true); }
  @Post(':id/close') @HttpCode(204) close(@Ctx() ctx: AuthedContext, @Id() id: string) { return this.support.close(ctx, id, true); }
}
