import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiHeader, ApiProduces, ApiTags } from '@nestjs/swagger';
import {
  conversationListSchema, createConversationSchema, exportSchema, MAX_FILE_BYTES, MAX_SPEECH_BYTES, organizationSchema, regenerateSchema, sendMessageSchema, shareSchema, tokenSchema, updateConversationSchema,
} from '@omniai/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { Ctx, OfFeature, OptionalUser, RateLimit, RequirePermission, type OrgContext, type RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { stream } from '../../common/sse.js';
import { SpeechService } from '../ai/speech.service.js';
import { ChatService } from './chat.service.js';
import { GenerationService } from './generation.service.js';

const Id = () => Param('id', ParseUUIDPipe);

@ApiTags('chat')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('chat.use')
@OfFeature('chat')
@Controller('chat')
export class ChatController {
  constructor(private readonly chat: ChatService, private readonly generation: GenerationService, private readonly speech: SpeechService) {}

  @Get('conversations')
  list(@Ctx() ctx: OrgContext, @Query(new ZodPipe(conversationListSchema)) query: z.output<typeof conversationListSchema>) {
    return this.chat.list(ctx, query);
  }

  @Post('conversations')
  @DocBody(createConversationSchema)
  create(@Ctx() ctx: OrgContext, @Body(new ZodPipe(createConversationSchema)) body: z.output<typeof createConversationSchema>) {
    return this.chat.create(ctx, body.folderId ?? null);
  }

  @Get('conversations/:id')
  detail(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.chat.detail(ctx, id);
  }

  @Patch('conversations/:id')
  @HttpCode(204)
  @DocBody(updateConversationSchema)
  update(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(updateConversationSchema)) body: z.output<typeof updateConversationSchema>) {
    return this.chat.update(ctx, id, body);
  }

  @Delete('conversations/:id')
  @HttpCode(204)
  async remove(@Ctx() ctx: OrgContext, @Id() id: string) {
    await this.generation.stop(ctx, id);
    await this.chat.remove(ctx, id);
  }

  /** Replies with a stream of ChatStreamEvent. Problems found before the reply starts are normal JSON errors. */
  @Post('conversations/:id/messages')
  @ApiProduces('text/event-stream')
  @DocBody(sendMessageSchema)
  async send(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(sendMessageSchema)) { modelId, ...message }: z.output<typeof sendMessageSchema>, @Res() res: Response) {
    await stream(res, await this.generation.prepare(ctx, id, { modelId, message }));
  }

  @Post('conversations/:id/messages/:messageId/regenerate')
  @ApiProduces('text/event-stream')
  @DocBody(regenerateSchema)
  async regenerate(@Ctx() ctx: OrgContext, @Id() id: string, @Param('messageId', ParseUUIDPipe) messageId: string, @Body(new ZodPipe(regenerateSchema)) { modelId }: z.output<typeof regenerateSchema>, @Res() res: Response) {
    await stream(res, await this.generation.prepare(ctx, id, { modelId, regenerate: messageId }));
  }

  /** Speech to text. The recording is not stored. */
  @Post('transcribe') @HttpCode(200) @RateLimit(60, 600) @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SPEECH_BYTES, files: 1 } }))
  transcribe(@Ctx() ctx: OrgContext, @UploadedFile() file?: { mimetype: string; buffer: Buffer }) {
    if (!file?.buffer.length) throw new AppError(400, 'VALIDATION_FAILED');
    return this.speech.said(ctx, 'chat', file.mimetype, file.buffer);
  }

  @Post('conversations/:id/stop')
  @HttpCode(204)
  stop(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.generation.stop(ctx, id);
  }

  @Get('conversations/:id/export')
  async export(@Ctx() ctx: OrgContext, @Id() id: string, @Query(new ZodPipe(exportSchema)) { format }: z.output<typeof exportSchema>, @Res() res: Response) {
    const file = await this.chat.export(ctx, id, format);
    res.setHeader('content-disposition', `attachment; filename="chat.${format}"`);
    res.type(`${file.type}; charset=utf-8`).send(file.body);
  }

  @Put('conversations/:id/share')
  @DocBody(shareSchema)
  share(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(shareSchema)) { access }: z.output<typeof shareSchema>) {
    return this.chat.share(ctx, id, access);
  }

  @Delete('conversations/:id/share')
  @HttpCode(204)
  unshare(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.chat.unshare(ctx, id);
  }

  @Get('folders')
  folders(@Ctx() ctx: OrgContext) {
    return this.chat.folders(ctx);
  }

  @Post('folders')
  @DocBody(organizationSchema)
  createFolder(@Ctx() ctx: OrgContext, @Body(new ZodPipe(organizationSchema)) { name }: { name: string }) {
    return this.chat.createFolder(ctx, name);
  }

  @Patch('folders/:id')
  @HttpCode(204)
  @DocBody(organizationSchema)
  renameFolder(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(organizationSchema)) { name }: { name: string }) {
    return this.chat.renameFolder(ctx, id, name);
  }

  @Delete('folders/:id')
  @HttpCode(204)
  removeFolder(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.chat.removeFolder(ctx, id);
  }

  @Post('attachments')
  @RateLimit(60, 600)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1 }, defParamCharset: 'utf8' } as object))
  upload(@Ctx() ctx: OrgContext, @UploadedFile() file?: { originalname: string; buffer: Buffer }) {
    if (!file) throw new AppError(400, 'VALIDATION_FAILED');
    return this.chat.upload(ctx, file.originalname, file.buffer);
  }

  @Get('attachments/:id/image')
  async image(@Ctx() ctx: OrgContext, @Id() id: string, @Res() res: Response) {
    const { mimeType, data } = await this.chat.image(ctx, id);
    res.setHeader('cache-control', 'private, max-age=86400');
    res.type(mimeType).send(data);
  }

  @Delete('attachments/:id')
  @HttpCode(204)
  removeUpload(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.chat.removeUpload(ctx, id);
  }
}

@ApiTags('chat')
@Controller('shared-chats')
export class SharedChatController {
  constructor(private readonly chat: ChatService) {}

  /** POST so that the token stays out of access logs. */
  @Post('open')
  @HttpCode(200)
  @OptionalUser()
  @RateLimit(60, 900)
  @DocBody(tokenSchema)
  open(@Ctx() ctx: RequestContext, @Body(new ZodPipe(tokenSchema)) { token }: { token: string }) {
    return this.chat.shared(ctx, token);
  }
}
