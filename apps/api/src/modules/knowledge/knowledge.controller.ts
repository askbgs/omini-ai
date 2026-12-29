import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiHeader, ApiTags } from '@nestjs/swagger';
import { documentUpdateSchema, knowledgeBaseSchema, knowledgeSearchSchema, MAX_FILE_BYTES, uploadOptionsSchema, websiteSchema } from '@omniai/shared';
import type { z } from 'zod';
import { Ctx, OfFeature, RateLimit, RequirePermission, type OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { KnowledgeService } from './knowledge.service.js';

const Id = () => Param('id', ParseUUIDPipe);
const DocumentId = () => Param('documentId', ParseUUIDPipe);

@ApiTags('knowledge')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('knowledge.use')
@OfFeature('knowledge')
@Controller('knowledge-bases')
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @Get()
  list(@Ctx() ctx: OrgContext) {
    return this.knowledge.list(ctx);
  }

  @Post()
  @DocBody(knowledgeBaseSchema)
  create(@Ctx() ctx: OrgContext, @Body(new ZodPipe(knowledgeBaseSchema)) body: z.output<typeof knowledgeBaseSchema>) {
    return this.knowledge.create(ctx, body);
  }

  @Get(':id')
  detail(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.knowledge.detail(ctx, id);
  }

  @Patch(':id')
  @HttpCode(204)
  @DocBody(knowledgeBaseSchema)
  update(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(knowledgeBaseSchema)) body: z.output<typeof knowledgeBaseSchema>) {
    return this.knowledge.update(ctx, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.knowledge.remove(ctx, id);
  }

  @Get(':id/documents')
  documents(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.knowledge.documents(ctx, id);
  }

  @Post(':id/documents')
  @RateLimit(120, 600)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, visibility: { type: 'string', enum: ['WORKSPACE', 'PRIVATE'] } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1 }, defParamCharset: 'utf8' } as object))
  upload(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(uploadOptionsSchema)) { visibility }: z.output<typeof uploadOptionsSchema>, @UploadedFile() file?: { originalname: string; buffer: Buffer }) {
    if (!file) throw new AppError(400, 'VALIDATION_FAILED');
    return this.knowledge.upload(ctx, id, file.originalname, file.buffer, visibility);
  }

  @Post(':id/websites')
  @RateLimit(60, 600)
  @DocBody(websiteSchema)
  website(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(websiteSchema)) { url, visibility }: z.output<typeof websiteSchema>) {
    return this.knowledge.addWebsite(ctx, id, url, visibility);
  }

  @Patch(':id/documents/:documentId')
  @HttpCode(204)
  @DocBody(documentUpdateSchema)
  updateDocument(@Ctx() ctx: OrgContext, @Id() id: string, @DocumentId() documentId: string, @Body(new ZodPipe(documentUpdateSchema)) { visibility }: z.output<typeof documentUpdateSchema>) {
    return this.knowledge.updateDocument(ctx, id, documentId, visibility);
  }

  @Delete(':id/documents/:documentId')
  @HttpCode(204)
  removeDocument(@Ctx() ctx: OrgContext, @Id() id: string, @DocumentId() documentId: string) {
    return this.knowledge.removeDocument(ctx, id, documentId);
  }

  @Post(':id/documents/:documentId/reindex')
  @HttpCode(204)
  @RateLimit(120, 600)
  reindexDocument(@Ctx() ctx: OrgContext, @Id() id: string, @DocumentId() documentId: string) {
    return this.knowledge.reindexDocument(ctx, id, documentId);
  }

  @Post(':id/reindex')
  @HttpCode(204)
  @RateLimit(10, 600)
  reindexAll(@Ctx() ctx: OrgContext, @Id() id: string) {
    return this.knowledge.reindexAll(ctx, id);
  }

  @Post(':id/search')
  @HttpCode(200)
  @RateLimit(60, 60)
  @DocBody(knowledgeSearchSchema)
  search(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(knowledgeSearchSchema)) body: z.output<typeof knowledgeSearchSchema>) {
    return this.knowledge.search(ctx, id, body);
  }
}
