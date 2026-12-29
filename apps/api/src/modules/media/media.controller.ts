import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiHeader, ApiTags } from '@nestjs/swagger';
import {
  assetListSchema, assetUpdateSchema, characterSchema, enhanceSchema, estimateSchema, imageSchema, MAX_FILE_BYTES, organizationSchema, pageSchema, storyboardCreateSchema, storyboardSchema, videoSchema,
} from '@omniai/shared';
import type { z } from 'zod';
import { Ctx, OfFeature, RateLimit, RequirePermission, type OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { MediaService } from './media.service.js';
import { StoryboardsService } from './storyboards.service.js';

const Id = () => Param('id', ParseUUIDPipe);
type In<S extends z.ZodType> = z.output<S>;

@ApiTags('images')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('media.use')
@OfFeature('images')
@Controller('images')
export class ImagesController {
  constructor(private readonly media: MediaService) {}

  /** Starts a job and answers at once. Ask for the job, or the list, to see the result. */
  @Post('generate')
  @RateLimit(60, 600)
  @DocBody(imageSchema)
  generate(@Ctx() ctx: OrgContext, @Body(new ZodPipe(imageSchema)) body: In<typeof imageSchema>) { return this.media.image(ctx, body); }

  @Post('edit')
  @RateLimit(60, 600)
  @DocBody(imageSchema)
  edit(@Ctx() ctx: OrgContext, @Body(new ZodPipe(imageSchema)) body: In<typeof imageSchema>) {
    if (!body.referenceIds.length) throw new AppError(400, 'VALIDATION_FAILED', [{ field: 'referenceIds', message: 'required' }]);
    return this.media.image(ctx, body.operation === 'CREATE' ? { ...body, operation: 'EDIT' } : body);
  }

  @Get()
  list(@Ctx() ctx: OrgContext, @Query(new ZodPipe(pageSchema)) page: In<typeof pageSchema>) { return this.media.generations(ctx, 'IMAGE', page); }

  @Get('jobs/:id')
  job(@Ctx() ctx: OrgContext, @Id() id: string) { return this.media.generation(ctx, id, 'IMAGE'); }
}

@ApiTags('videos')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('media.use')
@OfFeature('videos')
@Controller('videos')
export class VideosController {
  constructor(private readonly media: MediaService) {}

  @Post('generate')
  @RateLimit(30, 600)
  @DocBody(videoSchema)
  generate(@Ctx() ctx: OrgContext, @Body(new ZodPipe(videoSchema)) body: In<typeof videoSchema>) { return this.media.video(ctx, body); }

  @Get()
  list(@Ctx() ctx: OrgContext, @Query(new ZodPipe(pageSchema)) page: In<typeof pageSchema>) { return this.media.generations(ctx, 'VIDEO', page); }

  @Get('jobs/:id')
  job(@Ctx() ctx: OrgContext, @Id() id: string) { return this.media.generation(ctx, id, 'VIDEO'); }
}

@ApiTags('media')
@ApiHeader({ name: 'X-Organization-Id', required: true })
@RequirePermission('media.use')
@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService, private readonly boards: StoryboardsService) {}

  @Get('setup')
  setup() { return this.media.setup(); }

  @Post('estimate')
  @HttpCode(200)
  @RateLimit(300, 60)
  @DocBody(estimateSchema)
  estimate(@Body(new ZodPipe(estimateSchema)) body: In<typeof estimateSchema>) { return this.media.estimate(body); }

  @Post('enhance')
  @HttpCode(200)
  @RateLimit(30, 300)
  @DocBody(enhanceSchema)
  enhance(@Ctx() ctx: OrgContext, @Body(new ZodPipe(enhanceSchema)) { prompt, kind }: In<typeof enhanceSchema>) { return this.boards.enhance(ctx, prompt, kind); }

  @Post('generations/:id/cancel')
  @HttpCode(204)
  cancel(@Ctx() ctx: OrgContext, @Id() id: string) { return this.media.cancel(ctx, id); }

  @Delete('generations/:id')
  @HttpCode(204)
  removeGeneration(@Ctx() ctx: OrgContext, @Id() id: string) { return this.media.removeGeneration(ctx, id); }

  @Post('uploads')
  @RateLimit(60, 600)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1 }, defParamCharset: 'utf8' } as object))
  upload(@Ctx() ctx: OrgContext, @UploadedFile() file?: { originalname: string; buffer: Buffer }) {
    if (!file) throw new AppError(400, 'VALIDATION_FAILED');
    return this.media.upload(ctx, file.originalname, file.buffer);
  }

  @Get('assets')
  assets(@Ctx() ctx: OrgContext, @Query(new ZodPipe(assetListSchema)) query: In<typeof assetListSchema>) { return this.media.assets(ctx, query); }

  @Get('assets/:id')
  asset(@Ctx() ctx: OrgContext, @Id() id: string) { return this.media.asset(ctx, id); }

  @Patch('assets/:id')
  @HttpCode(204)
  @DocBody(assetUpdateSchema)
  updateAsset(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(assetUpdateSchema)) body: In<typeof assetUpdateSchema>) { return this.media.updateAsset(ctx, id, body); }

  @Delete('assets/:id')
  @HttpCode(204)
  removeAsset(@Ctx() ctx: OrgContext, @Id() id: string) { return this.media.removeAsset(ctx, id); }

  @Get('folders')
  folders(@Ctx() ctx: OrgContext) { return this.media.folders(ctx); }

  @Post('folders')
  @DocBody(organizationSchema)
  createFolder(@Ctx() ctx: OrgContext, @Body(new ZodPipe(organizationSchema)) { name }: { name: string }) { return this.media.createFolder(ctx, name); }

  @Patch('folders/:id')
  @HttpCode(204)
  @DocBody(organizationSchema)
  renameFolder(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(organizationSchema)) { name }: { name: string }) { return this.media.renameFolder(ctx, id, name); }

  @Delete('folders/:id')
  @HttpCode(204)
  removeFolder(@Ctx() ctx: OrgContext, @Id() id: string) { return this.media.removeFolder(ctx, id); }

  @Get('characters')
  characters(@Ctx() ctx: OrgContext) { return this.media.characters(ctx); }

  @Post('characters')
  @DocBody(characterSchema)
  createCharacter(@Ctx() ctx: OrgContext, @Body(new ZodPipe(characterSchema)) body: In<typeof characterSchema>) { return this.media.createCharacter(ctx, body); }

  @Delete('characters/:id')
  @HttpCode(204)
  removeCharacter(@Ctx() ctx: OrgContext, @Id() id: string) { return this.media.removeCharacter(ctx, id); }

  @Get('storyboards')
  storyboards(@Ctx() ctx: OrgContext) { return this.boards.list(ctx); }

  @Post('storyboards')
  @RateLimit(20, 600)
  @DocBody(storyboardCreateSchema)
  createStoryboard(@Ctx() ctx: OrgContext, @Body(new ZodPipe(storyboardCreateSchema)) { idea, scenes }: In<typeof storyboardCreateSchema>) { return this.boards.create(ctx, idea, scenes); }

  @Get('storyboards/:id')
  storyboard(@Ctx() ctx: OrgContext, @Id() id: string) { return this.boards.detail(ctx, id); }

  @Put('storyboards/:id')
  @HttpCode(204)
  @DocBody(storyboardSchema)
  updateStoryboard(@Ctx() ctx: OrgContext, @Id() id: string, @Body(new ZodPipe(storyboardSchema)) body: In<typeof storyboardSchema>) { return this.boards.update(ctx, id, body); }

  @Delete('storyboards/:id')
  @HttpCode(204)
  removeStoryboard(@Ctx() ctx: OrgContext, @Id() id: string) { return this.boards.remove(ctx, id); }
}
