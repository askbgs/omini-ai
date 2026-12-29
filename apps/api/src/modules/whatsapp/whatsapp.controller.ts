import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UploadedFile, UseInterceptors, type RawBodyRequest } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiHeader, ApiTags } from '@nestjs/swagger';
import {
  MAX_FILE_BYTES, pageSchema, waAnalyticsSchema, waConnectSchema, waContactListSchema, waContactSchema, waContactUpdateSchema, waConversationUpdateSchema, waInboxSchema, waNumberSchema, waRegisterSchema, waSendSchema, waTemplateSchema,
} from '@omniai/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import { Ctx, OfFeature, Public, RateLimit, RequirePermission, type OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { ConnectionsService } from './connections.service.js';
import { InboxService } from './inbox.service.js';
import { IncomingService } from './incoming.service.js';

const Id = () => Param('id', ParseUUIDPipe);
type In<S extends z.ZodType> = z.output<S>;

/** Called by Meta, not by browsers. Every delivery must carry a signature made with the app's secret. */
@ApiTags('whatsapp')
@Public()
@Controller('whatsapp/webhook')
export class WhatsappWebhookController {
  constructor(private readonly incoming: IncomingService) {}

  @Get(':id')
  @Header('content-type', 'text/plain; charset=utf-8')
  verify(@Id() id: string, @Query() query: Record<string, unknown>) { return this.incoming.verify(id, query); }

  @Post(':id')
  @HttpCode(200)
  async receive(@Id() id: string, @Req() req: RawBodyRequest<Request>, @Headers('x-hub-signature-256') signature?: string) {
    await this.incoming.receive(id, req.rawBody, signature);
    return { received: true };
  }
}

@ApiTags('whatsapp')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('whatsapp.use')
@OfFeature('whatsapp')
@Controller('whatsapp')
export class WhatsappController {
  constructor(private readonly setup: ConnectionsService, private readonly inbox: InboxService) {}

  // --- Setup ---

  @Get('connections')
  @RequirePermission('whatsapp.manage')
  connections(@Ctx() ctx: OrgContext) { return this.setup.list(ctx); }

  @Post('connections')
  @RequirePermission('whatsapp.manage')
  @RateLimit(20, 600)
  @DocBody(waConnectSchema)
  connect(@Ctx() ctx: OrgContext, @Body(new ZodPipe(waConnectSchema)) body: In<typeof waConnectSchema>) { return this.setup.connect(ctx, body); }

  @Post('connections/:id/refresh')
  @HttpCode(204)
  @RequirePermission('whatsapp.manage')
  @RateLimit(30, 300)
  refresh(@Ctx() ctx: OrgContext, @Id() id: string) { return this.setup.refresh(ctx, id); }

  /** With ?history=delete the conversations go too. */
  @Delete('connections/:id')
  @HttpCode(204)
  @RequirePermission('whatsapp.manage')
  disconnect(@Ctx() ctx: OrgContext, @Id() id: string, @Query('history') history?: string) { return this.setup.disconnect(ctx, id, history === 'delete'); }

  @Get('numbers')
  numbers(@Ctx() ctx: OrgContext) { return this.setup.numbers(ctx); }

  @Patch('numbers/:id')
  @HttpCode(204)
  @RequirePermission('whatsapp.manage')
  @DocBody(waNumberSchema)
  updateNumber(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(waNumberSchema)) body: In<typeof waNumberSchema>) { return this.setup.updateNumber(ctx, id, body); }

  @Post('numbers/:id/register')
  @HttpCode(204)
  @RequirePermission('whatsapp.manage')
  @RateLimit(5, 600)
  @DocBody(waRegisterSchema)
  register(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(waRegisterSchema)) { pin }: { pin: string }) { return this.setup.register(ctx, id, pin); }

  // --- Inbox ---

  @Get('conversations')
  conversations(@Ctx() ctx: OrgContext, @Query(new ZodPipe(waInboxSchema)) query: In<typeof waInboxSchema>) { return this.inbox.conversations(ctx, query); }

  @Get('conversations/:id')
  conversation(@Ctx() ctx: OrgContext, @Id() id: string) { return this.inbox.conversation(ctx, id); }

  @Patch('conversations/:id')
  @HttpCode(204)
  @DocBody(waConversationUpdateSchema)
  update(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(waConversationUpdateSchema)) body: In<typeof waConversationUpdateSchema>) { return this.inbox.update(ctx, id, body); }

  @Post('conversations/:id/read')
  @HttpCode(204)
  read(@Ctx() ctx: OrgContext, @Id() id: string) { return this.inbox.read(ctx, id); }

  @Get('conversations/:id/messages')
  messages(@Ctx() ctx: OrgContext, @Id() id: string, @Query(new ZodPipe(pageSchema)) page: In<typeof pageSchema>) { return this.inbox.messages(ctx, id, page); }

  @Post('messages')
  @RateLimit(120, 60)
  @DocBody(waSendSchema)
  send(@Ctx() ctx: OrgContext, @Body(new ZodPipe(waSendSchema)) body: In<typeof waSendSchema>) { return this.inbox.send(ctx, body); }

  @Post('conversations/:id/files')
  @RateLimit(60, 300)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, caption: { type: 'string' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1 }, defParamCharset: 'utf8' } as object))
  sendFile(@Ctx() ctx: OrgContext, @Id() id: string, @UploadedFile() file?: { originalname: string; buffer: Buffer }, @Body('caption') caption?: unknown) {
    if (!file) throw new AppError(400, 'VALIDATION_FAILED');
    return this.inbox.sendFile(ctx, id, file.originalname, file.buffer, typeof caption === 'string' ? caption.trim().slice(0, 1000) : '');
  }

  @Get('colleagues')
  colleagues(@Ctx() ctx: OrgContext) { return this.inbox.colleagues(ctx); }

  // --- Contacts ---

  @Get('contacts')
  contacts(@Ctx() ctx: OrgContext, @Query(new ZodPipe(waContactListSchema)) query: In<typeof waContactListSchema>) { return this.inbox.contacts(ctx, query); }

  @Post('contacts')
  @DocBody(waContactSchema)
  createContact(@Ctx() ctx: OrgContext, @Body(new ZodPipe(waContactSchema)) body: In<typeof waContactSchema>) { return this.inbox.createContact(ctx, body); }

  @Patch('contacts/:id')
  @HttpCode(204)
  @DocBody(waContactUpdateSchema)
  updateContact(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(waContactUpdateSchema)) body: In<typeof waContactUpdateSchema>) { return this.inbox.updateContact(ctx, id, body); }

  @Delete('contacts/:id')
  @HttpCode(204)
  @RequirePermission('whatsapp.manage')
  removeContact(@Ctx() ctx: OrgContext, @Id() id: string) { return this.inbox.removeContact(ctx, id); }

  // --- Templates and figures ---

  @Get('templates')
  templates(@Ctx() ctx: OrgContext) { return this.setup.templates(ctx); }

  @Post('templates')
  @HttpCode(204)
  @RequirePermission('whatsapp.manage')
  @RateLimit(20, 600)
  @DocBody(waTemplateSchema)
  createTemplate(@Ctx() ctx: OrgContext, @Body(new ZodPipe(waTemplateSchema)) body: In<typeof waTemplateSchema>) { return this.setup.createTemplate(ctx, body); }

  @Get('analytics')
  analytics(@Ctx() ctx: OrgContext, @Query(new ZodPipe(waAnalyticsSchema)) { days }: In<typeof waAnalyticsSchema>) { return this.inbox.analytics(ctx, days); }
}
