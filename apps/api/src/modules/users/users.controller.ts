import { Body, Controller, HttpCode, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { updateProfileSchema } from '@omniai/shared';
import type { z } from 'zod';
import { Ctx, Unconfirmed, type AuthedContext } from '../../common/context.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { Database } from '../../common/infra.module.js';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly db: Database) {}

  @Patch('me')
  @Unconfirmed()
  @HttpCode(204)
  @DocBody(updateProfileSchema)
  async update(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(updateProfileSchema)) body: z.output<typeof updateProfileSchema>) {
    await this.db.system.user.update({ where: { id: ctx.user.id }, data: body });
  }
}
