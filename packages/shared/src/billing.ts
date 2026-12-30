import { z } from 'zod';
import type { ErrorCode } from './domain.js';

export const PLAN_KEYS = ['FREE', 'STARTER', 'PRO', 'BUSINESS'] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];
export const CURRENCIES = ['LKR', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];
/** GIFT is not a way to pay: an administrator gave the plan away. */
export type Gateway = 'PAYHERE' | 'STRIPE' | 'PADDLE' | 'MANUAL' | 'GIFT';
export const PAYABLE = ['PAYHERE', 'STRIPE', 'PADDLE', 'MANUAL'] as const;
export type SubscriptionState = 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';
export type InvoiceState = 'OPEN' | 'PAID' | 'VOID' | 'REFUNDED';
export type PaymentState = 'SUCCEEDED' | 'FAILED' | 'REFUNDED' | 'CHARGEBACK' | 'REVIEW';

const text = (max: number) => z.string().trim().min(1, 'required').max(max, 'tooLong');
const line = (max: number) => text(max).refine((v) => !/[\r\n<>]/.test(v), 'invalid');
const secret = z.string().trim().max(500, 'tooLong').default('');
const cents = z.number({ error: 'invalid' }).int('invalid').min(100, 'invalid').max(1_000_000_000, 'invalid').nullable();
const count = (max: number) => z.number({ error: 'invalid' }).int('invalid').min(0, 'invalid').max(max, 'invalid');

export const billingProfileSchema = z.object({
  name: line(120), email: z.email('email').max(254), phone: z.string().trim().regex(/^\+?[\d ()-]{7,20}$/, 'phone'), address: line(300), city: line(80), country: line(60), taxNumber: z.string().trim().max(40, 'tooLong').default(''),
});
export type BillingProfileInput = z.output<typeof billingProfileSchema>;
export const checkoutSchema = z.object({ currency: z.enum(CURRENCIES), gateway: z.enum(PAYABLE), coupon: z.string().trim().toUpperCase().max(40).default('') })
  .and(z.discriminatedUnion('kind', [z.object({ kind: z.literal('PLAN'), plan: z.enum(PLAN_KEYS).exclude(['FREE']) }), z.object({ kind: z.literal('CREDITS'), packId: z.uuid() })]));
export type CheckoutInput = z.output<typeof checkoutSchema>;
export const quoteSchema = z.object({ code: z.string().trim().toUpperCase().min(1, 'required').max(40) });
export const claimSchema = z.object({ note: text(500) });
export const trialSchema = z.object({ plan: z.enum(PLAN_KEYS).exclude(['FREE']) });

/** How the browser goes on: with a form for PayHere, an address for Stripe and Paddle, or bank details. */
export type CheckoutStep = { invoiceId: string } & ({ type: 'form'; url: string; fields: Record<string, string> } | { type: 'redirect'; url: string } | { type: 'bank' });

export interface PlanItem {
  key: PlanKey; priceLkrCents: number | null; priceUsdCents: number | null; monthlyCredits: number; maxMembers: number; maxAgents: number | null; maxWorkflows: number | null; maxWhatsapp: number | null; video: boolean; customRoles: boolean; trialDays: number; trialCredits: number;
}
export interface PackItem { id: string; credits: number; priceLkrCents: number | null; priceUsdCents: number | null }
/** `payable`: a visitor could really pay in this currency today. */
export interface PublicPrices { plans: PlanItem[]; packs: PackItem[]; payable: Record<Currency, boolean> }
export interface SubscriptionItem {
  plan: PlanKey; status: SubscriptionState; currentPeriodStart: string; /** Null: the free credits of this workspace are not renewed. */ currentPeriodEnd: string | null; gateway: Gateway | null; currency: Currency | null; priceCents: number | null; coupon: string | null; canTry: boolean;
  usage: { members: number; agents: number; workflows: number; whatsapp: number };
}
export interface PaymentWays { LKR: Exclude<Gateway, 'GIFT'>[]; USD: Exclude<Gateway, 'GIFT'>[]; /** These are in test mode: no real money moves, and only administrators see them. */ test: Exclude<Gateway, 'GIFT'>[] }
/** What Paddle's script needs in the browser. This token is made for that and may be seen. */
export interface PaddlePage { token: string; test: boolean }
export interface Party { name: string; email: string; phone: string; address: string; city: string; country: string; taxNumber: string }
export interface InvoiceItem {
  id: string; number: string | null; reference: string; kind: 'PLAN' | 'CREDITS'; status: InvoiceState; gateway: Gateway; plan: PlanKey | null; credits: number; currency: Currency; listCents: number; coupon: string | null; totalCents: number; claimedAt: string | null; createdAt: string; paidAt: string | null;
}
export interface InvoiceDetail extends InvoiceItem { taxPercent: number; taxCents: number; buyer: Party; seller: Party; periodStart: string | null; periodEnd: string | null; bankDetails: string | null; problem: ErrorCode | null }

// --- Administration ---
export const planSchema = z.object({
  priceLkrCents: cents, priceUsdCents: cents, monthlyCredits: count(10_000_000), maxMembers: count(10_000).min(1, 'invalid'), maxAgents: count(10_000).nullable(), maxWorkflows: count(10_000).nullable(), maxWhatsapp: count(1000).nullable(), video: z.boolean(), customRoles: z.boolean(),
  trialDays: count(90), trialCredits: count(1_000_000), isActive: z.boolean(),
});
export const packSchema = z.object({ credits: count(100_000_000).min(1, 'invalid'), priceLkrCents: cents, priceUsdCents: cents, isActive: z.boolean() });
export const couponSchema = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,40}$/, 'couponCode'), percent: z.number({ error: 'invalid' }).int('invalid').min(1, 'invalid').max(90, 'invalid'), maxUses: count(1_000_000).min(1, 'invalid').nullable(), endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid').nullable() });
export const couponUpdateSchema = z.object({ isActive: z.boolean() });
const party = z.object({ name: z.string().trim().max(120, 'tooLong'), email: z.email('email').or(z.literal('')), phone: z.string().trim().max(30, 'tooLong'), address: z.string().trim().max(300, 'tooLong'), city: z.string().trim().max(80, 'tooLong'), country: z.string().trim().max(60, 'tooLong'), taxNumber: z.string().trim().max(40, 'tooLong') });
export const sellerSchema = z.object({ seller: party, taxPercent: z.number({ error: 'invalid' }).min(0, 'invalid').max(50, 'invalid'), graceDays: count(30) });
export const bankSchema = z.object({ enabled: z.boolean(), details: z.string().trim().max(2000, 'tooLong') }).refine((b) => !b.enabled || b.details, { path: ['details'], message: 'required' });
/** Secrets left empty keep what is saved. */
export const payhereSchema = z.object({ merchantId: z.string().trim().regex(/^\d{4,12}$/, 'merchantId'), merchantSecret: secret, appId: z.string().trim().min(4, 'required').max(100), appSecret: secret, sandbox: z.boolean(), usd: z.boolean() });
export const stripeSchema = z.object({ secretKey: z.string().trim().regex(/^(sk|rk)_(test|live)_\w{8,}$/, 'stripeKey').max(300) });
export const paddleSchema = z.object({ apiKey: z.string().trim().regex(/^pdl_(sdbx|live)_apikey_\w{20,}$/, 'paddleKey').max(300) });
export const paymentListSchema = z.object({ filter: z.enum(['all', 'waiting', 'problems']).default('all'), q: z.string().trim().max(100).default(''), cursor: z.uuid().optional() });
export const refundSchema = z.object({ reason: text(200), takeCredits: z.boolean().default(true), /** The money went back outside of OmniAI, by bank for example. */ outside: z.boolean().default(false) });
export const decisionSchema = z.object({ approve: z.boolean(), note: z.string().trim().max(300, 'tooLong').default('') });
export const workspaceSearchSchema = z.object({ q: z.string().trim().max(100).default('') });
export const giftSchema = z.object({ plan: z.enum(PLAN_KEYS), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid').nullable().default(null) });
export const adjustSchema = z.object({ credits: z.number({ error: 'invalid' }).min(-10_000_000, 'invalid').max(10_000_000, 'invalid').refine((n) => n !== 0, 'invalid'), reason: text(200) });

export interface AdminPlan extends PlanItem { isActive: boolean; workspaces: number }
export interface AdminPack extends PackItem { isActive: boolean }
export interface AdminCoupon { id: string; code: string; percent: number; maxUses: number | null; uses: number; endsAt: string | null; isActive: boolean }
export interface AdminBilling {
  /** This month so far and the six before, oldest first. Cents, refunds taken off. */
  months: { month: string; LKR: number; USD: number }[];
  /** What the running agreements bring in each month. */ recurring: { LKR: number; USD: number };
  paying: number; waiting: number; problems: number; creditsPerUsd: number; marginPercent: number; plans: AdminPlan[]; packs: AdminPack[]; coupons: AdminCoupon[];
}
export interface AdminPayment { id: string; /** An order that waits for a bank transfer has no payment yet. */ invoiceId: string | null; type: 'payment' | 'order'; workspace: string; number: string | null; reference: string; gateway: Gateway; status: PaymentState | 'WAITING'; currency: Currency; amountCents: number; what: string; note: string; at: string; canRefund: boolean; /** Paddle was asked and has not decided yet. */ refundAsked: boolean }
export interface AdminWorkspace { id: string; name: string; owner: string; plan: PlanKey; status: SubscriptionState; gateway: Gateway | null; periodEnd: string | null; credits: number; members: number; suspended: boolean }
export interface AdminGateways {
  seller: z.output<typeof sellerSchema>['seller']; taxPercent: number; graceDays: number; bank: z.output<typeof bankSchema>; encryptionReady: boolean;
  payhere: { merchantId: string; appId: string; hint: string; sandbox: boolean; usd: boolean; notifyUrl: string } | null; stripe: { hint: string; test: boolean; webhook: boolean } | null; paddle: { hint: string; test: boolean } | null;
}

/** The month after, on the same day, or on the last day when that month is shorter. */
export function addMonth(from: Date, anchorDay: number): Date {
  const y = from.getUTCFullYear(), m = from.getUTCMonth() + 1, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(anchorDay, last), from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds()));
}
export const afterCoupon = (cents: number, percent: number) => Math.max(1, Math.round((cents * (100 - percent)) / 100));
/** Prices include tax, so the share is taken out, not added. */
export const taxInside = (cents: number, percent: number) => Math.round((cents * percent) / (100 + percent));
/** What a customer writes on a bank transfer. */
export const reference = (invoiceId: string) => `OMNI-${invoiceId.slice(0, 8).toUpperCase()}`;
