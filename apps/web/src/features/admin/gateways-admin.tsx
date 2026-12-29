'use client';
import { bankSchema, paddleSchema, payhereSchema, sellerSchema, stripeSchema, type AdminGateways } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Button, Card, CheckRow, ConfirmDialog, ErrorNote, Field, PageTitle, Skeleton, TextArea } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { toNumber, useDraft } from '@/lib/use-draft';
import { cn } from '@/lib/utils';

const KEY = ['admin', 'gateways'];
function useSaved() {
  const client = useQueryClient(), toast = useToast(), t = useTranslations('common');
  return async () => { toast(t('saved')); await client.invalidateQueries({ queryKey: KEY }); };
}
const link = (href: string) => (chunks: ReactNode) => <a href={href} target="_blank" rel="noreferrer" className="font-medium text-accent underline underline-offset-4">{chunks}</a>;

export function GatewaysAdmin() {
  const t = useTranslations();
  const { data, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => api<AdminGateways>('/admin/billing/settings') });
  return (
    <>
      <PageTitle>{t('adminGateways.title')}</PageTitle>
      <p className="-mt-4 mb-6 text-muted">{t('admin.scope')}</p>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-96 rounded-3xl" />}
      {data && <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2"><Payhere data={data} /><PaddleCard data={data} /><StripeCard data={data} /><Bank data={data} /><Seller data={data} /></div>}
    </>
  );
}

function State({ on, test }: { on: boolean; test?: boolean }) {
  const t = useTranslations('adminGateways.state');
  return <span className="flex items-center gap-2 text-sm font-medium"><span aria-hidden className={cn('size-2.5 rounded-full', !on ? 'bg-muted' : test ? 'bg-fill' : 'bg-good')} />{t(!on ? 'off' : test ? 'test' : 'on')}</span>;
}
function Remove({ gateway, name }: { gateway: 'payhere' | 'stripe' | 'paddle'; name: string }) {
  const t = useTranslations('adminGateways');
  const client = useQueryClient();
  const [asking, setAsking] = useState(false);
  const remove = useMutation({ mutationFn: () => api(`/admin/billing/settings/${gateway}`, { method: 'DELETE' }), onSettled: () => { setAsking(false); return client.invalidateQueries({ queryKey: KEY }); } });
  return <><Button variant="danger" onClick={() => setAsking(true)}>{t('remove')}</Button>{remove.error && <div className="w-full"><ErrorNote error={remove.error} /></div>}<ConfirmDialog open={asking} onOpenChange={setAsking} busy={remove.isPending} onConfirm={() => remove.mutate()} title={t('removeTitle', { name })} body={t('removeBody')} action={t('remove')} /></>;
}

function Payhere({ data: { payhere: p, encryptionReady } }: { data: AdminGateways }) {
  const t = useTranslations('adminGateways');
  const errors = useTranslations('errors');
  const saved = useSaved();
  const f = useDraft({
    start: { merchantId: p?.merchantId ?? '', merchantSecret: '', appId: p?.appId ?? '', appSecret: '', sandbox: p?.sandbox ?? true, usd: p?.usd ?? false }, convert: (d) => d, schema: payhereSchema,
    submit: (body) => api('/admin/billing/settings/payhere', { method: 'PUT', body }), onSuccess: async () => { f.set({ merchantSecret: '', appSecret: '' }); await saved(); },
  });
  const portal = f.draft.sandbox ? 'https://sandbox.payhere.lk/merchant/sign-up' : 'https://www.payhere.lk/merchant/sign-up';
  return (
    <Card title="PayHere" action={<State on={!!p} test={p?.sandbox} />}>
      <p className="-mt-2 mb-5 text-sm text-muted">{t('payhereBody')}</p>
      {!encryptionReady ? <p className="text-sm text-muted">{errors('ENCRYPTION_NOT_CONFIGURED')}</p> : (
        <form method="post" noValidate onSubmit={f.submit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('merchantId')} inputMode="numeric" autoComplete="off" {...f.field('merchantId')} /><Field label={t('merchantSecret')} type="password" autoComplete="off" hint={p ? t('kept', { hint: p.hint }) : undefined} {...f.field('merchantSecret')} />
            <Field label={t('appId')} autoComplete="off" {...f.field('appId')} /><Field label={t('appSecret')} type="password" autoComplete="off" hint={p ? t('keptPlain') : undefined} {...f.field('appSecret')} />
          </div>
          <div className="-mx-3"><CheckRow title={t('sandbox')} body={t('sandboxBody')} checked={f.draft.sandbox} onChange={(e) => f.set({ sandbox: e.target.checked })} /><CheckRow title={t('usd')} body={t('usdBody')} checked={f.draft.usd} onChange={(e) => f.set({ usd: e.target.checked })} /></div>
          {f.mutation.error && <ErrorNote error={f.mutation.error} />}
          <div className="flex flex-wrap gap-2"><Button type="submit" busy={f.mutation.isPending}>{t('testAndSave')}</Button>{p && <Remove gateway="payhere" name="PayHere" />}</div>
        </form>
      )}
      <details className="mt-6 border-t pt-4 text-sm"><summary className="cursor-pointer font-medium">{t('how')}</summary>
        <ol className="mt-3 list-decimal space-y-2.5 pl-5 marker:text-muted"><li>{t.rich('ph1', { a: link(portal) })}</li><li>{t('ph2', { domain: typeof location === 'undefined' ? '' : location.hostname })}</li><li>{t('ph3')}</li><li>{t(f.draft.sandbox ? 'phAny' : 'ph4')}</li><li>{t('ph5')}</li></ol>
      </details>
    </Card>
  );
}
/** Paddle is asked to prepare everything itself. What only a person can do stands in the list. */
const PERMISSIONS = ['Transactions: read, write', 'Subscriptions: read, write', 'Adjustments: read, write', 'Customer portal sessions: write', 'Client-side tokens: read, write', 'Notification settings: read, write', 'Checkout settings: read, write'];
function PaddleCard({ data: { paddle: p, encryptionReady } }: { data: AdminGateways }) {
  const t = useTranslations('adminGateways');
  const errors = useTranslations('errors');
  const saved = useSaved();
  const f = useDraft({ start: { apiKey: '' }, convert: (d) => d, schema: paddleSchema, submit: (body) => api('/admin/billing/settings/paddle', { method: 'PUT', body }), onSuccess: async () => { f.set({ apiKey: '' }); await saved(); } });
  const domain = typeof location === 'undefined' ? '' : location.hostname;
  return (
    <Card title="Paddle" action={<State on={!!p} test={p?.test} />}>
      <p className="-mt-2 mb-5 text-sm text-muted">{t('paddleBody')}</p>
      {!encryptionReady ? <p className="text-sm text-muted">{errors('ENCRYPTION_NOT_CONFIGURED')}</p> : (
        <form method="post" noValidate onSubmit={f.submit} className="space-y-4">
          <Field label={t('paddleKey')} type="password" autoComplete="off" placeholder="pdl_…" hint={p ? t('replace', { hint: p.hint }) : undefined} {...f.field('apiKey')} />
          {f.mutation.error && <ErrorNote error={f.mutation.error} />}
          <div className="flex flex-wrap gap-2"><Button type="submit" busy={f.mutation.isPending}>{t('testAndSave')}</Button>{p && <Remove gateway="paddle" name="Paddle" />}</div>
        </form>
      )}
      <div className="mt-5 space-y-2 rounded-2xl bg-raised p-4 text-sm"><p>{t.rich('paddleRules', { a: link('https://www.paddle.com/legal/acceptable-use-policy') })}</p><p>{t('paddleFee')}</p></div>
      <details className="mt-5 border-t pt-4 text-sm"><summary className="cursor-pointer font-medium">{t('how')}</summary>
        <ol className="mt-3 list-decimal space-y-2.5 pl-5 marker:text-muted">
          <li>{t.rich('pd1', { a: link('https://sandbox-login.paddle.com/signup') })}</li>
          <li>{t('pd2')}<ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-muted">{PERMISSIONS.map((x) => <li key={x}>{x}</li>)}</ul></li>
          <li>{t('pd3')}</li><li>{t.rich('pd4', { domain, a: link('https://login.paddle.com/signup') })}</li>
        </ol>
      </details>
    </Card>
  );
}
function StripeCard({ data: { stripe: s, encryptionReady } }: { data: AdminGateways }) {
  const t = useTranslations('adminGateways');
  const errors = useTranslations('errors');
  const saved = useSaved();
  const f = useDraft({ start: { secretKey: '' }, convert: (d) => d, schema: stripeSchema, submit: (body) => api('/admin/billing/settings/stripe', { method: 'PUT', body }), onSuccess: async () => { f.set({ secretKey: '' }); await saved(); } });
  return (
    <Card title="Stripe" action={<State on={!!s} test={s?.test} />}>
      <p className="-mt-2 mb-5 text-sm text-muted">{t('stripeBody')}</p>
      {!encryptionReady ? <p className="text-sm text-muted">{errors('ENCRYPTION_NOT_CONFIGURED')}</p> : (
        <form method="post" noValidate onSubmit={f.submit} className="space-y-4">
          <Field label={t('secretKey')} type="password" autoComplete="off" placeholder="sk_…" hint={s ? t('replace', { hint: s.hint }) : undefined} {...f.field('secretKey')} />
          {f.mutation.error && <ErrorNote error={f.mutation.error} />}
          <div className="flex flex-wrap gap-2"><Button type="submit" busy={f.mutation.isPending}>{t('testAndSave')}</Button>{s && <Remove gateway="stripe" name="Stripe" />}</div>
        </form>
      )}
      <p className="mt-5 rounded-2xl bg-raised p-4 text-sm">{t.rich('stripeCountry', { a: link('https://stripe.com/global') })}</p>
      <details className="mt-5 border-t pt-4 text-sm"><summary className="cursor-pointer font-medium">{t('how')}</summary>
        <ol className="mt-3 list-decimal space-y-2.5 pl-5 marker:text-muted"><li>{t.rich('st1', { a: link('https://dashboard.stripe.com/apikeys') })}</li><li>{t('st2')}</li><li>{t.rich('st3', { a: link('https://dashboard.stripe.com/settings/billing/portal') })}</li></ol>
      </details>
    </Card>
  );
}
function Bank({ data: { bank } }: { data: AdminGateways }) {
  const t = useTranslations('adminGateways');
  const common = useTranslations('common');
  const f = useDraft({ start: bank, convert: (d) => d, schema: bankSchema, submit: (body) => api('/admin/billing/settings/bank', { method: 'PUT', body }), onSuccess: useSaved() });
  return (
    <Card title={t('bank')} action={<State on={bank.enabled} />}>
      <p className="-mt-2 mb-5 text-sm text-muted">{t('bankBody')}</p>
      <form method="post" noValidate onSubmit={f.submit} className="space-y-4">
        <TextArea label={t('bankDetails')} hint={t('bankHint')} rows={4} {...f.field('details')} />
        <div className="-mx-3"><CheckRow title={t('bankOn')} checked={f.draft.enabled} onChange={(e) => f.set({ enabled: e.target.checked })} /></div>
        {f.mutation.error && <ErrorNote error={f.mutation.error} />}
        <Button type="submit" busy={f.mutation.isPending}>{common('save')}</Button>
      </form>
    </Card>
  );
}
function Seller({ data }: { data: AdminGateways }) {
  const t = useTranslations();
  const f = useDraft({
    start: { ...data.seller, taxPercent: String(data.taxPercent), graceDays: String(data.graceDays) }, convert: ({ taxPercent, graceDays, ...seller }) => ({ seller, taxPercent: toNumber(taxPercent), graceDays: toNumber(graceDays) }), schema: sellerSchema,
    submit: (body) => api('/admin/billing/settings', { method: 'PUT', body }), onSuccess: useSaved(),
  });
  const party = (k: keyof AdminGateways['seller']) => ({ ...f.field(k), error: f.wrong[`seller.${k}`] });
  return (
    <Card title={t('adminGateways.seller')}>
      <p className="-mt-2 mb-5 text-sm text-muted">{t('adminGateways.sellerBody')}</p>
      <form method="post" noValidate onSubmit={f.submit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t('billing.profile.name')} {...party('name')} /><Field label={t('billing.profile.email')} type="email" {...party('email')} /><Field label={t('billing.profile.phone')} {...party('phone')} /><Field label={t('billing.profile.taxNumber')} {...party('taxNumber')} />
          <div className="sm:col-span-2"><Field label={t('billing.profile.address')} {...party('address')} /></div><Field label={t('billing.profile.city')} {...party('city')} /><Field label={t('billing.profile.country')} {...party('country')} />
          <Field label={t('adminGateways.tax')} inputMode="decimal" hint={t('adminGateways.taxHint')} {...f.field('taxPercent')} /><Field label={t('adminGateways.grace')} inputMode="numeric" hint={t('adminGateways.graceHint')} {...f.field('graceDays')} />
        </div>
        {f.mutation.error && <ErrorNote error={f.mutation.error} />}
        <Button type="submit" busy={f.mutation.isPending}>{t('common.save')}</Button>
      </form>
    </Card>
  );
}
