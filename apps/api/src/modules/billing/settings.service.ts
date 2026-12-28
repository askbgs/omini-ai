import { Inject, Injectable } from '@nestjs/common';
import { decryptSecret, encryptSecret } from '@omniai/ai';
import type { AdminGateways, bankSchema, Currency, Gateway, payhereSchema, PaymentWays, sellerSchema } from '@omniai/shared';
import type { Env } from '@omniai/shared/server';
import { z } from 'zod';
import type { AuthedContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { GatewayError, PayHere, Stripe } from './gateways.js';

const KEYS = { seller: 'billing', bank: 'billing:bank', payhere: 'billing:payhere', stripe: 'billing:stripe' } as const;
const empty = { name: '', email: '', phone: '', address: '', city: '', country: 'Sri Lanka', taxNumber: '' };
const sellerSaved = z.object({ seller: z.object({ name: z.string(), email: z.string(), phone: z.string(), address: z.string(), city: z.string(), country: z.string(), taxNumber: z.string() }).default(empty), taxPercent: z.number().default(0), graceDays: z.number().default(7) });
const bankSaved = z.object({ enabled: z.boolean().default(false), details: z.string().default('') });
const payhereSaved = z.object({ merchantId: z.string(), appId: z.string(), sandbox: z.boolean(), usd: z.boolean(), ciphertext: z.string(), hint: z.string() });
const stripeSaved = z.object({ ciphertext: z.string(), hint: z.string(), test: z.boolean() });

/** Who sells, and how money can arrive. Keys of the gateways are stored encrypted. */
@Injectable()
export class BillingSettings {
  constructor(private readonly db: Database, private readonly audit: AuditService, @Inject(ENV) private readonly env: Env) {}

  private async row(key: keyof typeof KEYS) { return (await this.db.system.systemSetting.findUnique({ where: { key: KEYS[key] } }))?.value; }
  private key() { if (!this.env.AI_ENCRYPTION_KEY) throw new AppError(503, 'ENCRYPTION_NOT_CONFIGURED'); return this.env.AI_ENCRYPTION_KEY; }
  private async write(ctx: AuthedContext, key: keyof typeof KEYS, value: object | null) {
    await this.db.system.$transaction(async (tx) => {
      if (value) await tx.systemSetting.upsert({ where: { key: KEYS[key] }, create: { key: KEYS[key], value }, update: { value } }); else await tx.systemSetting.deleteMany({ where: { key: KEYS[key] } });
      await this.audit.record(tx, ctx, 'admin.billing_settings', null, { part: key, change: value ? 'saved' : 'removed' });
    });
  }
  payhereUrl() { return `${this.env.APP_URL}/api/v1/billing/webhooks/payhere`; }
  stripeUrl() { return `${this.env.APP_URL}/api/v1/billing/webhooks/stripe`; }

  async seller() { return sellerSaved.parse((await this.row('seller')) ?? {}); }
  async bank() { return bankSaved.parse((await this.row('bank')) ?? {}); }
  async payhere(): Promise<PayHere | null> {
    const row = await this.row('payhere');
    if (!row) return null;
    const { ciphertext, ...s } = payhereSaved.parse(row);
    return new PayHere({ ...s, ...(JSON.parse(decryptSecret(ciphertext, this.key(), 'billing:payhere')) as { merchantSecret: string; appSecret: string }) }, this.env.INTEGRATIONS_TEST_URL);
  }
  async stripe(): Promise<Stripe | null> {
    const row = await this.row('stripe');
    return row ? new Stripe(JSON.parse(decryptSecret(stripeSaved.parse(row).ciphertext, this.key(), 'billing:stripe')) as { secretKey: string; webhookSecret: string }, this.env.INTEGRATIONS_TEST_URL) : null;
  }
  /** No gateway serves every currency. Rupees go through PayHere, dollars through Stripe, or through PayHere if its account may take them. */
  async ways(): Promise<PaymentWays> {
    const [p, s, bank] = await Promise.all([this.row('payhere'), this.row('stripe'), this.bank()]), payhere = p ? payhereSaved.parse(p) : null, stripe = s ? stripeSaved.parse(s) : null;
    const manual: Exclude<Gateway, 'GIFT'>[] = bank.enabled ? ['MANUAL'] : [];
    return { LKR: [...(payhere ? (['PAYHERE'] as const) : []), ...manual], USD: [...(stripe ? (['STRIPE'] as const) : []), ...(payhere?.usd ? (['PAYHERE'] as const) : []), ...manual], test: !!payhere?.sandbox || !!stripe?.test };
  }
  async assertWay(currency: Currency, gateway: Exclude<Gateway, 'GIFT'>) { if (!(await this.ways())[currency].includes(gateway)) throw new AppError(409, 'GATEWAY_NOT_READY'); }

  async overview(): Promise<AdminGateways> {
    const [seller, bank, p, s] = await Promise.all([this.seller(), this.bank(), this.row('payhere'), this.row('stripe')]), payhere = p ? payhereSaved.parse(p) : null, stripe = s ? stripeSaved.parse(s) : null;
    return {
      ...seller, bank, encryptionReady: !!this.env.AI_ENCRYPTION_KEY, payhere: payhere && { merchantId: payhere.merchantId, appId: payhere.appId, hint: payhere.hint, sandbox: payhere.sandbox, usd: payhere.usd, notifyUrl: this.payhereUrl() }, stripe: stripe && { hint: stripe.hint, test: stripe.test, webhook: true },
    };
  }
  saveSeller(ctx: AuthedContext, value: z.output<typeof sellerSchema>) { return this.write(ctx, 'seller', value); }
  saveBank(ctx: AuthedContext, value: z.output<typeof bankSchema>) { return this.write(ctx, 'bank', value); }

  async savePayhere(ctx: AuthedContext, { merchantSecret, appSecret, ...s }: z.output<typeof payhereSchema>) {
    const row = await this.row('payhere'), old = row ? (JSON.parse(decryptSecret(payhereSaved.parse(row).ciphertext, this.key(), 'billing:payhere')) as { merchantSecret: string; appSecret: string }) : null;
    const secrets = { merchantSecret: merchantSecret || old?.merchantSecret || '', appSecret: appSecret || old?.appSecret || '' };
    const missing = (['merchantSecret', 'appSecret'] as const).filter((k) => !secrets[k]);
    if (missing.length) throw new AppError(400, 'VALIDATION_FAILED', missing.map((field) => ({ field, message: 'required' })));
    // Without a working app key nobody could cancel, so a plan must not be sold.
    await new PayHere({ ...s, ...secrets }, this.env.INTEGRATIONS_TEST_URL).check().catch(asAppError);
    await this.write(ctx, 'payhere', { ...s, ciphertext: encryptSecret(JSON.stringify(secrets), this.key(), 'billing:payhere'), hint: `…${secrets.merchantSecret.slice(-4)}` });
  }
  async saveStripe(ctx: AuthedContext, { secretKey }: { secretKey: string }) {
    this.key();
    const webhookSecret = await new Stripe({ secretKey, webhookSecret: '' }, this.env.INTEGRATIONS_TEST_URL).register(this.stripeUrl()).catch(asAppError);
    await this.write(ctx, 'stripe', { ciphertext: encryptSecret(JSON.stringify({ secretKey, webhookSecret }), this.key(), 'billing:stripe'), hint: `…${secretKey.slice(-4)}`, test: Stripe.isTest(secretKey) });
  }
  /** Not while customers are still paying through it: their payments could no longer be read, and they could not cancel. */
  async remove(ctx: AuthedContext, gateway: 'payhere' | 'stripe') {
    const kind = gateway === 'payhere' ? 'PAYHERE' : 'STRIPE';
    const [running, open] = await Promise.all([this.db.system.subscription.count({ where: { gateway: kind, status: { in: ['ACTIVE', 'PAST_DUE'] } } }), this.db.system.gatewayCancellation.count({ where: { gateway: kind, doneAt: null } })]);
    if (running + open) throw new AppError(409, 'PAYMENT_CLOSED', { running: running + open });
    await this.write(ctx, gateway, null);
  }
}

/** For requests of a person: what the gateway said travels along as a detail. */
export function asAppError(e: unknown): never {
  if (e instanceof GatewayError) throw new AppError(e.code === 'GATEWAY_UNREACHABLE' ? 503 : 409, e.code, e.said ? [{ field: 'said', message: e.said.slice(0, 300) }] : undefined);
  throw e;
}
