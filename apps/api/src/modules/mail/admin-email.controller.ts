import { randomUUID } from 'node:crypto';
import { Body, Controller, Delete, Get, HttpCode, Inject, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { decryptSecret, encryptSecret } from '@omniai/ai';
import { emailSettingsSchema, type AdminEmailOverview, type Locale } from '@omniai/shared';
import { EMAIL_SECRET_CONTEXT, EMAIL_SETTING, EmailError, isTestSender, renderEmail, sendWithResend, type Env, type SavedEmailSettings } from '@omniai/shared/server';
import type { z } from 'zod';
import { Ctx, PlatformAdmin, RateLimit, Unconfirmed, type AuthedContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { DocBody, ZodPipe } from '../../common/http.js';
import { Database, ENV } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { MailService } from './mail.service.js';

@ApiTags('admin')
@PlatformAdmin('settings')
@Unconfirmed() // if codes do not arrive, somebody must be able to repair the settings
@Controller('admin/email')
export class AdminEmailController {
  constructor(
    private readonly db: Database,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  async overview(): Promise<AdminEmailOverview> {
    const saved = await this.mail.saved();
    const encryptionReady = !!this.env.AI_ENCRYPTION_KEY;
    if (saved) return { source: 'saved', keyHint: saved.hint, fromName: saved.fromName, fromAddress: saved.fromAddress, testOnly: isTestSender(saved.fromAddress), encryptionReady };
    const resend = this.env.EMAIL_TRANSPORT === 'resend';
    const [, name, address] = /^(.*?)\s*<(.+)>$/.exec(this.env.EMAIL_FROM ?? '') ?? [null, '', this.env.EMAIL_FROM ?? ''];
    return { source: resend ? 'environment' : null, keyHint: null, fromName: (resend && name) || 'OmniAI', fromAddress: resend ? address! : '', testOnly: resend && isTestSender(address!), encryptionReady };
  }

  /** Sends a real test to the administrator first. Nothing is saved unless the provider accepts it. */
  @Put()
  @HttpCode(204)
  @RateLimit(10, 900)
  @DocBody(emailSettingsSchema)
  async save(@Ctx() ctx: AuthedContext, @Body(new ZodPipe(emailSettingsSchema)) input: z.output<typeof emailSettingsSchema>) {
    const master = this.env.AI_ENCRYPTION_KEY;
    if (!master) throw new AppError(503, 'ENCRYPTION_NOT_CONFIGURED');
    const { fromName, fromAddress } = input;
    let { apiKey } = input;
    if (!apiKey) {
      const saved = await this.mail.saved();
      if (!saved) throw new AppError(400, 'VALIDATION_FAILED', [{ field: 'apiKey', message: 'required' }]);
      try { apiKey = decryptSecret(saved.ciphertext, master, EMAIL_SECRET_CONTEXT); } catch { throw new AppError(400, 'EMAIL_KEY_INVALID'); }
    }
    const message = renderEmail({ to: ctx.user.email, locale: ctx.user.locale as Locale, template: 'test', vars: { url: this.env.APP_URL } });
    try {
      await sendWithResend({ apiKey, from: `${fromName} <${fromAddress}>`, baseUrl: this.env.RESEND_BASE_URL }, ctx.user.email, message, `test-${randomUUID()}`);
    } catch (error) {
      if (error instanceof EmailError) throw new AppError(error.permanent ? 400 : 503, error.code);
      throw error;
    }
    const value: SavedEmailSettings = { fromName, fromAddress, ciphertext: encryptSecret(apiKey, master, EMAIL_SECRET_CONTEXT), hint: `…${apiKey.slice(-4)}` };
    await this.db.system.$transaction(async (tx) => {
      await tx.systemSetting.upsert({ where: { key: EMAIL_SETTING }, create: { key: EMAIL_SETTING, value }, update: { value } });
      await this.audit.record(tx, ctx, 'admin.email_saved', null, { from: fromAddress, hint: value.hint });
    });
  }

  @Delete()
  @HttpCode(204)
  async remove(@Ctx() ctx: AuthedContext) {
    await this.db.system.$transaction(async (tx) => {
      await tx.systemSetting.deleteMany({ where: { key: EMAIL_SETTING } });
      await this.audit.record(tx, ctx, 'admin.email_removed', null);
    });
  }
}
