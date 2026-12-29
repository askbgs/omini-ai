'use client';
import { afterCoupon, billingProfileSchema, CURRENCIES, PLAN_KEYS, type BillingProfileInput, type CheckoutStep, type Currency, type Gateway, type PackItem, type PaymentWays, type PlanItem, type SubscriptionItem } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Landmark, CreditCard } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { LegalLinks } from '@/components/legal-links';
import { Button, Card, controlStyles, ErrorNote, Field, PageTitle, Skeleton, TextArea } from '@/components/ui';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';
import { rememberOrder } from './pay';

type Way = Exclude<Gateway, 'GIFT'>;
/** PayHere takes its order as a form that the browser sends itself. */
function sendForm(url: string, fields: Record<string, string>) {
  const form = document.createElement('form');
  form.method = 'post'; form.action = url; form.hidden = true;
  for (const [name, value] of Object.entries(fields)) { const i = document.createElement('input'); i.type = 'hidden'; i.name = name; i.value = value; form.append(i); }
  document.body.append(form);
  form.submit();
}

export function Checkout() {
  const t = useTranslations();
  const query = useSearchParams();
  const { me } = useWorkspace();
  const plan = PLAN_KEYS.find((k) => k === query.get('plan') && k !== 'FREE'), packId = query.get('pack'), currency = CURRENCIES.find((c) => c === query.get('currency')) ?? 'LKR';
  const plans = useOrgQuery<PlanItem[]>('/billing/plans'), packs = useOrgQuery<PackItem[]>('/billing/packs'), ways = useOrgQuery<PaymentWays>('/billing/ways'), sub = useOrgQuery<SubscriptionItem>('/billing/subscription'), profile = useOrgQuery<{ profile: BillingProfileInput | null }>('/billing/profile', { refetchOnWindowFocus: false, staleTime: Infinity });
  const failed = [plans, packs, ways, sub, profile].find((q) => q.error), item = plan ? plans.data?.find((p) => p.key === plan) : packs.data?.find((p) => p.id === packId);
  const cost = item && (currency === 'LKR' ? item.priceLkrCents : item.priceUsdCents), ready = plans.data && packs.data && ways.data && sub.data && profile.data;
  return (
    <>
      <Link href="/billing/plans" className="mb-5 inline-flex min-h-8 items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="size-4" />{t('billing.plansTitle')}</Link>
      <PageTitle>{t('billing.checkout')}</PageTitle>
      {failed ? <ErrorNote error={failed.error} onRetry={() => void failed.refetch()} /> : !ready ? <Skeleton className="h-96 rounded-3xl" />
        : !item || !cost || !ways.data![currency].length ? <p className="text-muted">{t('errors.NOT_FOR_SALE')}</p>
        : <Form key={item && 'key' in item ? item.key : packId} plan={plan as PlanItem['key'] | undefined} packId={packId} currency={currency} cost={cost} credits={'monthlyCredits' in item ? item.monthlyCredits : item.credits} ways={ways.data![currency]} test={ways.data!.test} sub={sub.data!}
          start={profile.data!.profile ?? { name: me.user.name, email: me.user.email, phone: '', address: '', city: '', country: 'Sri Lanka', taxNumber: '' }} />}
    </>
  );
}

function Form(p: { plan: PlanItem['key'] | undefined; packId: string | null; currency: Currency; cost: number; credits: number; ways: Way[]; test: Way[]; sub: SubscriptionItem; start: BillingProfileInput }) {
  const t = useTranslations();
  const format = useFormat();
  const router = useRouter();
  const client = useQueryClient();
  const { org } = useWorkspace();
  const [way, setWay] = useState<Way>(p.ways[0]!);
  const [code, setCode] = useState('');
  const [coupon, setCoupon] = useState<{ code: string; percent: number } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const check = useMutation({ mutationFn: () => api<{ percent: number }>('/billing/coupon', { method: 'POST', org: org.id, body: { code } }), onSuccess: ({ percent }) => setCoupon({ code: code.trim().toUpperCase(), percent }) });
  const total = coupon ? afterCoupon(p.cost, coupon.percent) : p.cost;
  const form = useApiForm<BillingProfileInput, CheckoutStep>({
    schema: billingProfileSchema as never, defaultValues: p.start,
    submit: async (body) => {
      await api('/billing/profile', { method: 'PUT', org: org.id, body });
      return api<CheckoutStep>('/billing/checkout', { method: 'POST', org: org.id, body: { currency: p.currency, gateway: way, coupon: coupon?.code ?? '', ...(p.plan ? { kind: 'PLAN', plan: p.plan } : { kind: 'CREDITS', packId: p.packId }) } });
    },
    onSuccess: (step) => {
      void client.invalidateQueries({ queryKey: ['org', org.id] });
      if (step.type === 'bank') return router.push(`/billing/invoices/${step.invoiceId}`);
      setLeaving(true);
      if (way === 'PADDLE') rememberOrder(new URL(step.url).searchParams.get('_ptxn') ?? '', { invoiceId: step.invoiceId, email: form.getValues().email });
      if (step.type === 'form') sendForm(step.url, step.fields); else location.assign(step.url);
    },
  });
  const old = p.plan && p.sub.gateway && p.sub.gateway !== 'GIFT' && p.sub.status !== 'CANCELLED';
  return (
    <form method="post" noValidate onSubmit={(e) => { if (!code.trim() || coupon) return form.onSubmit(e); e.preventDefault(); check.mutate(); /* a code that was typed but not applied: show the new total first */ }} className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
      <Card title={t('billing.whoPays')} className="lg:col-span-3">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t('billing.profile.name')} autoComplete="name" {...form.field('name')} /><Field label={t('billing.profile.email')} type="email" autoComplete="email" {...form.field('email')} />
          <Field label={t('billing.profile.phone')} type="tel" autoComplete="tel" {...form.field('phone')} /><Field label={t('billing.profile.taxNumber')} {...form.field('taxNumber')} />
          <div className="sm:col-span-2"><TextArea label={t('billing.profile.address')} rows={1} autoComplete="street-address" {...form.field('address')} /></div>
          <Field label={t('billing.profile.city')} autoComplete="address-level2" {...form.field('city')} /><Field label={t('billing.profile.country')} autoComplete="country-name" {...form.field('country')} />
        </div>
      </Card>
      <Card title={t('billing.order')} className="lg:sticky lg:top-6 lg:col-span-2">
        <dl className="space-y-2.5 text-sm">
          <div className="flex justify-between gap-4"><dt>{p.plan ? t('billing.planLine', { plan: t(`plans.${p.plan}`) }) : t('billing.creditsLine', { credits: format.number(p.credits) })}</dt><dd className="tabular-nums">{format.money(p.cost, p.currency)}</dd></div>
          {coupon && <div className="flex justify-between gap-4 text-good"><dt>{t('billing.couponLine', { code: coupon.code, percent: coupon.percent })}</dt><dd className="tabular-nums">−{format.money(p.cost - total, p.currency)}</dd></div>}
          <div className="flex items-baseline justify-between gap-4 border-t pt-3 text-base font-bold"><dt>{t(p.plan ? 'billing.totalMonth' : 'billing.total')}</dt><dd className="text-2xl tabular-nums">{format.money(total, p.currency)}</dd></div>
        </dl>
        <div className="mt-4">
          {coupon ? <button type="button" className="text-sm font-medium text-muted underline underline-offset-4 hover:text-ink" onClick={() => { setCoupon(null); setCode(''); }}>{t('billing.removeCoupon')}</button> : (
            <div className="flex gap-2">
              <input aria-label={t('billing.coupon')} placeholder={t('billing.coupon')} value={code} onChange={(e) => { setCode(e.target.value); check.reset(); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (code.trim()) check.mutate(); } }} className={cn(controlStyles, 'uppercase placeholder:normal-case')} />
              <Button variant="secondary" disabled={!code.trim()} busy={check.isPending} onClick={() => check.mutate()}>{t('billing.apply')}</Button>
            </div>
          )}
          {check.error && <p role="alert" className="mt-1.5 text-sm text-bad">{t(`errors.${check.error instanceof ApiError ? check.error.code : 'INTERNAL'}`)}</p>}
        </div>
        <fieldset className="mt-6">
          <legend className="mb-2 text-sm font-medium">{t('billing.how')}</legend>
          <div className="space-y-2">
            {p.ways.map((w) => (
              <label key={w} className={cn('flex cursor-pointer items-start gap-3 rounded-2xl border p-4 text-sm has-focus-visible:outline-2 has-focus-visible:outline-accent', way === w ? 'border-fill bg-fill/10' : 'hover:bg-raised')}>
                <input type="radio" name="way" className="sr-only" checked={way === w} onChange={() => setWay(w)} />
                {w === 'MANUAL' ? <Landmark aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" /> : <CreditCard aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" />}
                <span><span className="block font-semibold">{t(`billing.ways.${w}`)}</span><span className="text-muted">{t(`billing.waysBody.${w}`)}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        {p.test.includes(way) && <p className="mt-4 text-sm text-muted">{t('billing.testMode')}</p>}
        {old && <p className="mt-4 text-sm text-muted">{t('billing.replaces', { plan: t(`plans.${p.sub.plan}`) })}</p>}
        {form.mutation.error && <div className="mt-4"><ErrorNote error={form.mutation.error} /></div>}
        <Button type="submit" className="mt-5 w-full" busy={form.mutation.isPending || leaving}>{way === 'MANUAL' ? t('billing.orderNow') : t('billing.pay', { amount: format.money(total, p.currency) })}</Button>
        <p className="mt-3 text-sm text-muted">{t(p.plan && way !== 'MANUAL' ? 'billing.agree' : 'billing.agreeOnce')}</p>
        <LegalLinks className="mt-4 border-t pt-4" />
      </Card>
    </form>
  );
}
