import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { inviteSchema, memberRoleSchema, organizationSchema, roleSchema, tokenSchema } from '@omniai/shared';
import type { z } from 'zod';
import { Ctx, Public, RateLimit, RequirePermission, type AuthedContext, type OrgContext } from '../../common/context.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { Database } from '../../common/infra.module.js';
import { OrganizationsService } from './organizations.service.js';

const OrgHeader = () => ApiHeader({ name: 'X-Organization-Id', required: true, description: 'Workspace the request acts in' });

@ApiTags('organizations')
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService, private readonly db: Database) {}

  @Post()
  @RateLimit(5, 3600)
  @DocBody(organizationSchema)
  async create(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(organizationSchema)) body: z.output<typeof organizationSchema>) {
    const org = await this.db.system.$transaction((tx) => this.orgs.create(tx, ctx, ctx.user.id, body.name));
    return { id: org.id, name: org.name };
  }

  @Patch('current')
  @OrgHeader()
  @RequirePermission('org.update')
  @DocBody(organizationSchema)
  rename(@Ctx() ctx: OrgContext, @Body(new ZodPipe(organizationSchema)) body: z.output<typeof organizationSchema>) {
    return this.orgs.rename(ctx, body.name);
  }

  @Get('current/members')
  @OrgHeader()
  @RequirePermission('members.read')
  members(@Ctx() ctx: OrgContext) {
    return this.orgs.members(ctx);
  }

  @Patch('current/members/:id')
  @HttpCode(204)
  @OrgHeader()
  @RequirePermission('members.manage')
  @DocBody(memberRoleSchema)
  changeRole(@Ctx() ctx: OrgContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(memberRoleSchema)) body: z.output<typeof memberRoleSchema>) {
    return this.orgs.changeRole(ctx, id, body.role);
  }

  /** Any member may remove themselves; removing others needs members.manage (checked in the service). */
  @Delete('current/members/:id')
  @HttpCode(204)
  @OrgHeader()
  @RequirePermission('members.read')
  remove(@Ctx() ctx: OrgContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.orgs.removeMember(ctx, id);
  }

  @Get('current/roles') @OrgHeader() @RequirePermission('members.read') roles(@Ctx() ctx: OrgContext) { return this.orgs.roles(ctx); }
  @Post('current/roles') @OrgHeader() @RequirePermission('members.manage') @DocBody(roleSchema)
  addRole(@Ctx() ctx: OrgContext, @Body(new ZodPipe(roleSchema)) body: z.output<typeof roleSchema>) { return this.orgs.saveRole(ctx, null, body); }
  @Put('current/roles/:id') @HttpCode(200) @OrgHeader() @RequirePermission('members.manage') @DocBody(roleSchema)
  changeRights(@Ctx() ctx: OrgContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(roleSchema)) body: z.output<typeof roleSchema>) { return this.orgs.saveRole(ctx, id, body); }
  @Delete('current/roles/:id') @HttpCode(204) @OrgHeader() @RequirePermission('members.manage')
  removeRole(@Ctx() ctx: OrgContext, @Param('id', ParseUUIDPipe) id: string) { return this.orgs.removeRole(ctx, id); }

  @Get('current/invitations')
  @OrgHeader()
  @RequirePermission('members.invite')
  invitations(@Ctx() ctx: OrgContext) {
    return this.orgs.invitations(ctx);
  }

  @Post('current/invitations')
  @OrgHeader()
  @RequirePermission('members.invite')
  @RateLimit(10, 3600)
  @DocBody(inviteSchema)
  invite(@Ctx() ctx: OrgContext, @Body(new ZodPipe(inviteSchema)) body: z.output<typeof inviteSchema>) {
    return this.orgs.invite(ctx, body.email, body.role);
  }

  @Delete('current/invitations/:id')
  @HttpCode(204)
  @OrgHeader()
  @RequirePermission('members.invite')
  revoke(@Ctx() ctx: OrgContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.orgs.revokeInvitation(ctx, id);
  }

  @Post('invitations/preview')
  @HttpCode(200)
  @Public()
  @RateLimit(20, 900)
  @DocBody(tokenSchema)
  preview(@Body(new ZodPipe(tokenSchema)) body: z.output<typeof tokenSchema>) {
    return this.orgs.previewInvitation(body.token);
  }

  @Post('invitations/accept')
  @HttpCode(200)
  @RateLimit(20, 900)
  @DocBody(tokenSchema)
  accept(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(tokenSchema)) body: z.output<typeof tokenSchema>) {
    return this.orgs.acceptInvitation(ctx, body.token);
  }
}
