import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiHeader, ApiProduces, ApiTags } from '@nestjs/swagger';
import {
  accountStartSchema, assistantRunSchema, assistantSettingsSchema, calendarLinkSchema, eventRangeSchema, eventSchema, executionListSchema, MAX_SPEECH_BYTES, personalMemorySchema, personalMemoryUpdateSchema, personalTaskListSchema, personalTaskSchema,
  personalTaskUpdateSchema, reminderSchema, reminderUpdateSchema, routineSchema, routineUpdateSchema,
} from '@omniai/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { Ctx, OfFeature, RateLimit, RequirePermission, type OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { stream } from '../../common/sse.js';
import { AgentRunner } from '../agents/agent-runner.js';
import { AgentsService } from '../agents/agents.service.js';
import { AccountsService, ownerOf } from '../integrations/accounts.service.js';
import { asAppError } from '../integrations/integrations.service.js';
import { AssistantService } from './assistant.service.js';
import { AssistantClock } from './clock.js';

const Id = () => Param('id', ParseUUIDPipe);
type Out<S extends z.ZodType> = z.output<S>;
const connectionQuery = z.object({ connectionId: z.uuid() });

/** Everything a person keeps with their assistant. No route takes a user id: it is always the one who asks. */
@ApiTags('assistant')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('assistant.use')
@OfFeature('assistant')
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService, private readonly runner: AgentRunner, private readonly agents: AgentsService, private readonly accounts: AccountsService, private readonly clock: AssistantClock) {}

  @Get() overview(@Ctx() ctx: OrgContext) { return this.assistant.overview(ctx); }
  @Patch() @HttpCode(204) @DocBody(assistantSettingsSchema)
  update(@Ctx() ctx: OrgContext, @Body(new ZodPipe(assistantSettingsSchema)) body: Out<typeof assistantSettingsSchema>) { return this.assistant.update(ctx, body); }

  // --- Conversation ---

  /** Replies with a stream of AgentRunEvent. Actions that wait for approval are answered at /agent-executions/{id}/decide. */
  @Post('execute') @RateLimit(60, 600) @ApiProduces('text/event-stream') @DocBody(assistantRunSchema)
  async execute(@Ctx() ctx: OrgContext, @Body(new ZodPipe(assistantRunSchema)) body: Out<typeof assistantRunSchema>, @Res() res: Response) { await stream(res, await this.runner.start(ctx, await this.assistant.agentId(ctx), body)); }
  @Get('threads') async threads(@Ctx() ctx: OrgContext) { return this.agents.threads(ctx, await this.assistant.agentId(ctx)); }
  @Get('executions') async executions(@Ctx() ctx: OrgContext, @Query(new ZodPipe(executionListSchema)) { threadId }: Out<typeof executionListSchema>) { return this.agents.executions(ctx, await this.assistant.agentId(ctx), threadId); }
  /** Writes a draft of a note about a conversation. It is only kept when the person saves it as a memory. */
  @Post('threads/:id/summary') @HttpCode(200) @RateLimit(20, 600)
  summary(@Ctx() ctx: OrgContext, @Id() id: string) { return this.assistant.summarise(ctx, id); }
  /** Speech to text. The recording is not stored. */
  @Post('transcribe') @HttpCode(200) @RateLimit(60, 600) @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SPEECH_BYTES, files: 1 } }))
  transcribe(@Ctx() ctx: OrgContext, @UploadedFile() file?: { mimetype: string; buffer: Buffer }) { if (!file?.buffer.length) throw new AppError(400, 'VALIDATION_FAILED'); return this.assistant.transcribe(ctx, file.mimetype, file.buffer); }
  /** The person's own knowledge base, made on first use. Files are added through /knowledge-bases/{id}/documents. */
  @Post('documents') @HttpCode(200) documents(@Ctx() ctx: OrgContext) { return this.assistant.personalDocuments(ctx); }

  // --- Tasks and reminders ---

  @Get('tasks') tasks(@Ctx() ctx: OrgContext, @Query(new ZodPipe(personalTaskListSchema)) { view }: Out<typeof personalTaskListSchema>) { return this.assistant.tasks(ctx, view); }
  @Post('tasks') @DocBody(personalTaskSchema)
  addTask(@Ctx() ctx: OrgContext, @Body(new ZodPipe(personalTaskSchema)) body: Out<typeof personalTaskSchema>) { return this.assistant.addTask(ctx, body); }
  @Patch('tasks/:id') @HttpCode(204) @DocBody(personalTaskUpdateSchema)
  changeTask(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(personalTaskUpdateSchema)) body: Out<typeof personalTaskUpdateSchema>) { return this.assistant.changeTask(ctx, id, body); }
  @Delete('tasks/:id') @HttpCode(204) removeTask(@Ctx() ctx: OrgContext, @Id() id: string) { return this.assistant.removeTask(ctx, id); }

  @Get('reminders') reminders(@Ctx() ctx: OrgContext) { return this.assistant.reminders(ctx); }
  @Post('reminders') @DocBody(reminderSchema)
  addReminder(@Ctx() ctx: OrgContext, @Body(new ZodPipe(reminderSchema)) body: Out<typeof reminderSchema>) { return this.assistant.addReminder(ctx, body); }
  @Patch('reminders/:id') @HttpCode(204) @DocBody(reminderUpdateSchema)
  changeReminder(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(reminderUpdateSchema)) body: Out<typeof reminderUpdateSchema>) { return this.assistant.changeReminder(ctx, id, body); }
  @Delete('reminders/:id') @HttpCode(204) removeReminder(@Ctx() ctx: OrgContext, @Id() id: string) { return this.assistant.removeReminder(ctx, id); }

  // --- Memory ---

  @Get('memory') memories(@Ctx() ctx: OrgContext) { return this.assistant.memories(ctx); }
  @Post('memory') @DocBody(personalMemorySchema)
  remember(@Ctx() ctx: OrgContext, @Body(new ZodPipe(personalMemorySchema)) body: Out<typeof personalMemorySchema>) { return this.assistant.remember(ctx, body); }
  @Patch('memory/:id') @HttpCode(204) @DocBody(personalMemoryUpdateSchema)
  changeMemory(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(personalMemoryUpdateSchema)) body: Out<typeof personalMemoryUpdateSchema>) { return this.assistant.changeMemory(ctx, id, body); }
  @Delete('memory/:id') @HttpCode(204) forget(@Ctx() ctx: OrgContext, @Id() id: string) { return this.assistant.forget(ctx, id); }

  // --- Scheduled tasks ---

  @Get('routines') routines(@Ctx() ctx: OrgContext) { return this.assistant.routines(ctx); }
  @Post('routines') @DocBody(routineSchema)
  addRoutine(@Ctx() ctx: OrgContext, @Body(new ZodPipe(routineSchema)) body: Out<typeof routineSchema>) { return this.assistant.addRoutine(ctx, body); }
  @Patch('routines/:id') @HttpCode(204) @DocBody(routineUpdateSchema)
  changeRoutine(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(routineUpdateSchema)) body: Out<typeof routineUpdateSchema>) { return this.assistant.changeRoutine(ctx, id, body); }
  @Delete('routines/:id') @HttpCode(204) removeRoutine(@Ctx() ctx: OrgContext, @Id() id: string) { return this.assistant.removeRoutine(ctx, id); }
  /** Does it once, now. The result arrives like the scheduled ones. */
  @Post('routines/:id/run') @HttpCode(204) @RateLimit(20, 600)
  async runRoutine(@Ctx() ctx: OrgContext, @Id() id: string) { await this.assistant.mine(ctx, id); await this.clock.now(ctx.org.id, id); }

  // --- Calendars and mailboxes ---

  @Get('accounts') accountList(@Ctx() ctx: OrgContext) { return this.accounts.overview(ctx); }
  /** Returns the address of the sign-in page at Google or Microsoft. */
  @Post('accounts/start') @HttpCode(200) @RateLimit(20, 600) @DocBody(accountStartSchema)
  startAccount(@Ctx() ctx: OrgContext, @Body(new ZodPipe(accountStartSchema)) body: Out<typeof accountStartSchema>) { return this.accounts.start(ctx, body); }
  @Post('accounts/link') @RateLimit(20, 600) @DocBody(calendarLinkSchema)
  addLink(@Ctx() ctx: OrgContext, @Body(new ZodPipe(calendarLinkSchema)) body: Out<typeof calendarLinkSchema>) { return this.accounts.addLink(ctx, body); }
  @Delete('accounts/:id') @HttpCode(204) removeAccount(@Ctx() ctx: OrgContext, @Id() id: string) { return this.accounts.remove(ctx, id); }

  @Get('events') @RateLimit(120, 600)
  async events(@Ctx() ctx: OrgContext, @Query(new ZodPipe(eventRangeSchema)) { from, days }: Out<typeof eventRangeSchema>) { return this.accounts.events(ownerOf(ctx), from, days, await this.assistant.timezone(ctx)); }
  @Post('events') @RateLimit(60, 600) @DocBody(eventSchema)
  async addEvent(@Ctx() ctx: OrgContext, @Body(new ZodPipe(eventSchema)) body: Out<typeof eventSchema>) { return { id: await this.accounts.createEvent(ctx, body, await this.assistant.timezone(ctx)).catch(asAppError) }; }
  @Patch('events/:eventId') @HttpCode(204) @RateLimit(60, 600) @DocBody(eventSchema)
  async changeEvent(@Ctx() ctx: OrgContext, @Param('eventId') eventId: string, @Body(new ZodPipe(eventSchema)) body: Out<typeof eventSchema>) { await this.accounts.changeEvent(ctx, eventId, body, await this.assistant.timezone(ctx)).catch(asAppError); }
  @Delete('events/:eventId') @HttpCode(204) @RateLimit(60, 600)
  async removeEvent(@Ctx() ctx: OrgContext, @Param('eventId') eventId: string, @Query(new ZodPipe(connectionQuery)) { connectionId }: Out<typeof connectionQuery>) { await this.accounts.removeEvent(ctx, eventId, connectionId).catch(asAppError); }
}
