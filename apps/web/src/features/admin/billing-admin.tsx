'use client';
import { couponSchema, packSchema, planSchema, type AdminBilling, type AdminCoupon, type AdminPack, type AdminPlan, type Currency } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Card, CheckRow, Dialog, ErrorNote, Field, PageTitle, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { Bars } from '@/features/billing/bars';
import { Tag } from '@/features/billing/parts';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { fromCents, toCents, toNumber, useDraft } from '@/lib/use-draft';

const KEY = ['admin', 'billing'];
const useReload = () => { const client = useQueryClient(); return () => client.invalidateQueries({ queryKey: KEY }); };

export function BillingAdmin() {
  const t = useTranslations();
  const { data, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => api<AdminBilling>('/admin/billing') });
  return (
    <>
      <PageTitle>{t('adminBilling.title')}</PageTitle>
      <p className="-mt-4 mb-6 text-muted">{t('admin.scope')}</p>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-96 rounded-3xl" />}
      {data && <div className="space-y-4"><Income data={data} /><Plans data={data} /><Packs data={data} /><Coupons data={data} /></div>}
    </>
  );
}

function Income({ data }: { data: AdminBilling }) {
  const t = useTranslations('adminBilling');
  const format = useFormat();
  const used = (['LKR', 'USD'] as const).filter((c) => data.months.some((m) => m[c]) || data.recurring[c]);
  const month = (m: string) => { const [y, n] = m.split('-').map(Number); return new Intl.DateTimeFormat('en-LK', { month: 'short' }).format(new Date(Date.UTC(y!, n! - 1, 15))); };
  return (
    <Card title={t('income')} action={<div className="flex flex-wrap gap-2">{data.waiting > 0 && <Button asChild size="sm" className="max-w-full shrink text-center"><Link href="/admin/payments?filter=waiting">{t('waiting', { count: data.waiting })}</Link></Button>}{data.problems > 0 && <Button asChild size="sm" variant="danger" className="max-w-full shrink text-center"><Link href="/admin/payments?filter=problems">{t('problems', { count: data.problems })}</Link></Button>}</div>}>
      {!used.length ? <p className="text-sm text-muted">{t('noIncome')}</p> : (
        <div className="grid grid-cols-1 gap-x-12 gap-y-8 lg:grid-cols-2">
          {used.map((c) => (
            <div key={c}>
              <p className="text-3xl font-extrabold tracking-tight tabular-nums">{format.money(data.recurring[c], c)}</p><p className="mb-5 text-sm text-muted">{t('recurring', { currency: c })}</p>
              <Bars height="h-36" label={t('received', { currency: c })} points={data.months.map((m) => ({ key: m.month, name: month(m.month), value: m[c] }))} show={(n) => format.money(Math.round(n / 100) * 100, c)} />
            </div>
          ))}
        </div>
      )}
      <p className="mt-5 text-sm text-muted">{t('paying', { count: data.paying })}</p>
    </Card>
  );
}

const money = (x: { priceLkrCents: number | null; priceUsdCents: number | null }, format: ReturnType<typeof useFormat>) => (['LKR', 'USD'] as Currency[]).map((c) => [c === 'LKR' ? x.priceLkrCents : x.priceUsdCents, c] as const).filter(([v]) => v).map(([v, c]) => format.money(v!, c));

function Plans({ data }: { data: AdminBilling }) {
  const t = useTranslations();
  const format = useFormat();
  const [editing, setEditing] = useState<AdminPlan | null>(null);
  return (
    <Card title={t('billing.plansTitle')}>
      <p className="-mt-2 mb-4 max-w-2xl text-sm text-muted">{t('adminBilling.plansHint')}</p>
      <ul className="divide-y">
        {data.plans.map((p) => {
          const m = money(p, format);
          return (
            <li key={p.key} className="flex flex-wrap items-center gap-x-6 gap-y-1 py-3.5 text-sm">
              <span className="flex w-40 items-center gap-2 text-base font-semibold">{t(`plans.${p.key}`)}{!p.isActive && <Tag>{t('adminBilling.off')}</Tag>}</span>
              <span className="min-w-44 flex-1 tabular-nums">{p.key === 'FREE' ? t('adminBilling.freePlan') : m.length ? m.join(', ') : <span className="text-accent">{t('billing.noPrice')}</span>}</span>
              <span className="min-w-44 text-muted">{t('billing.monthly', { credits: format.number(p.monthlyCredits) })}</span>
              <span className="w-32 text-muted">{t('adminBilling.workspaces', { count: p.workspaces })}</span>
              <Button variant="secondary" size="sm" aria-label={`${t('adminBilling.edit')}: ${t(`plans.${p.key}`)}`} onClick={() => setEditing(p)}>{t('adminBilling.edit')}</Button>
            </li>
          );
        })}
      </ul>
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} title={editing ? t(`plans.${editing.key}`) : ''}>{editing && <PlanForm plan={editing} data={data} done={() => setEditing(null)} />}</Dialog>
    </Card>
  );
}

function PlanForm({ plan: p, data, done }: { plan: AdminPlan; data: AdminBilling; done: () => void }) {
  const t = useTranslations('adminBilling');
  const format = useFormat();
  const toast = useToast();
  const common = useTranslations('common');
  const reload = useReload(), free = p.key === 'FREE', limit = (n: number | null) => (n === null ? '' : String(n));
  const f = useDraft({
    start: { priceLkrCents: free ? '' : fromCents(p.priceLkrCents), priceUsdCents: free ? '' : fromCents(p.priceUsdCents), monthlyCredits: String(p.monthlyCredits), maxMembers: String(p.maxMembers), maxAgents: limit(p.maxAgents), maxWorkflows: limit(p.maxWorkflows), maxWhatsapp: limit(p.maxWhatsapp), trialDays: String(p.trialDays), trialCredits: String(p.trialCredits), video: p.video, customRoles: p.customRoles, isActive: p.isActive },
    convert: (d) => ({ ...d, priceLkrCents: toCents(d.priceLkrCents), priceUsdCents: toCents(d.priceUsdCents), monthlyCredits: toNumber(d.monthlyCredits), maxMembers: toNumber(d.maxMembers), maxAgents: toNumber(d.maxAgents), maxWorkflows: toNumber(d.maxWorkflows), maxWhatsapp: toNumber(d.maxWhatsapp), trialDays: toNumber(d.trialDays), trialCredits: toNumber(d.trialCredits) }),
    schema: planSchema, submit: (body) => api(`/admin/billing/plans/${p.key}`, { method: 'PUT', body }), onSuccess: async () => { toast(common('saved')); await reload(); done(); },
  });
  return (
    <form method="post" onSubmit={f.submit} noValidate className="space-y-4">
      {!free && <div className="grid grid-cols-2 gap-3"><Field label={t('priceLkr')} inputMode="decimal" hint={t('noSale')} {...f.field('priceLkrCents')} /><Field label={t('priceUsd')} inputMode="decimal" hint={t('noSale')} {...f.field('priceUsdCents')} /></div>}
      <Field label={t('monthlyCredits')} inputMode="numeric" hint={<Cost data={data} credits={f.draft.monthlyCredits} />} {...f.field('monthlyCredits')} />
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('maxMembers')} inputMode="numeric" {...f.field('maxMembers')} /><Field label={t('maxAgents')} inputMode="numeric" placeholder={t('unlimited')} {...f.field('maxAgents')} />
        <Field label={t('maxWorkflows')} inputMode="numeric" placeholder={t('unlimited')} {...f.field('maxWorkflows')} /><Field label={t('maxWhatsapp')} inputMode="numeric" placeholder={t('unlimited')} {...f.field('maxWhatsapp')} />
        {!free && <><Field label={t('trialDays')} inputMode="numeric" hint={t('trialHint')} {...f.field('trialDays')} /><Field label={t('trialCredits')} inputMode="numeric" {...f.field('trialCredits')} /></>}
      </div>
      <div className="-mx-3"><CheckRow title={t('video')} checked={f.draft.video} onChange={(e) => f.set({ video: e.target.checked })} /><CheckRow title={t('customRoles')} checked={f.draft.customRoles} onChange={(e) => f.set({ customRoles: e.target.checked })} />{!free && <CheckRow title={t('onSale')} body={t('onSaleBody')} checked={f.draft.isActive} onChange={(e) => f.set({ isActive: e.target.checked })} />}</div>
      {p.workspaces > 0 && <p className="text-sm text-muted">{t('affects', { count: format.number(p.workspaces) })}</p>}
      {f.mutation.error && <ErrorNote error={f.mutation.error} />}
      <Button type="submit" busy={f.mutation.isPending}>{common('save')}</Button>
    </form>
  );
}
/** What the AI services charge at most if every credit is used, so that nobody sells below cost by accident. */
function Cost({ data, credits }: { data: AdminBilling; credits: string }) {
  const t = useTranslations('adminBilling');
  const n = toNumber(credits);
  return n ? t('cost', { usd: `$${(n / data.creditsPerUsd / (1 + data.marginPercent / 100)).toFixed(2)}` }) : null;
}

function Packs({ data }: { data: AdminBilling }) {
  const t = useTranslations();
  const format = useFormat();
  const [editing, setEditing] = useState<AdminPack | 'new' | null>(null);
  return (
    <Card title={t('adminBilling.packs')} action={<Button variant="secondary" size="sm" onClick={() => setEditing('new')}><Plus />{t('adminBilling.addPack')}</Button>}>
      <p className="-mt-2 mb-4 max-w-2xl text-sm text-muted">{t('adminBilling.packsHint')}</p>
      <ul className="divide-y">
        {data.packs.map((p) => { const m = money(p, format); return (
          <li key={p.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 py-3.5 text-sm"><span className="flex w-56 items-center gap-2 font-semibold">{t('billing.creditsLine', { credits: format.number(p.credits) })}{!p.isActive && <Tag>{t('adminBilling.off')}</Tag>}</span><span className="min-w-40 flex-1 tabular-nums">{m.length ? m.join(', ') : <span className="text-accent">{t('billing.noPrice')}</span>}</span><Button variant="secondary" size="sm" aria-label={`${t('adminBilling.edit')}: ${format.number(p.credits)}`} onClick={() => setEditing(p)}>{t('adminBilling.edit')}</Button></li>
        ); })}
      </ul>
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} title={t('adminBilling.pack')}>{editing && <PackForm pack={editing === 'new' ? null : editing} data={data} done={() => setEditing(null)} />}</Dialog>
    </Card>
  );
}
function PackForm({ pack: p, data, done }: { pack: AdminPack | null; data: AdminBilling; done: () => void }) {
  const t = useTranslations('adminBilling');
  const common = useTranslations('common');
  const reload = useReload(), after = async () => { await reload(); done(); };
  const f = useDraft({
    start: { credits: p ? String(p.credits) : '', priceLkrCents: fromCents(p?.priceLkrCents ?? null), priceUsdCents: fromCents(p?.priceUsdCents ?? null), isActive: p?.isActive ?? true },
    convert: (d) => ({ ...d, credits: toNumber(d.credits), priceLkrCents: toCents(d.priceLkrCents), priceUsdCents: toCents(d.priceUsdCents) }),
    schema: packSchema, submit: async (body) => { await api<unknown>(`/admin/billing/packs${p ? `/${p.id}` : ''}`, { method: p ? 'PUT' : 'POST', body }); }, onSuccess: after,
  });
  const remove = useMutation({ mutationFn: () => api(`/admin/billing/packs/${p!.id}`, { method: 'DELETE' }), onSuccess: after });
  return (
    <form method="post" onSubmit={f.submit} noValidate className="space-y-4">
      <Field label={t('packCredits')} inputMode="numeric" hint={<Cost data={data} credits={f.draft.credits} />} {...f.field('credits')} />
      <div className="grid grid-cols-2 gap-3"><Field label={t('priceLkr')} inputMode="decimal" hint={t('noSale')} {...f.field('priceLkrCents')} /><Field label={t('priceUsd')} inputMode="decimal" hint={t('noSale')} {...f.field('priceUsdCents')} /></div>
      <div className="-mx-3"><CheckRow title={t('onSale')} checked={f.draft.isActive} onChange={(e) => f.set({ isActive: e.target.checked })} /></div>
      {(f.mutation.error ?? remove.error) && <ErrorNote error={f.mutation.error ?? remove.error} />}
      <div className="flex gap-2"><Button type="submit" busy={f.mutation.isPending}>{common('save')}</Button>{p && <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}>{t('delete')}</Button>}</div>
    </form>
  );
}

function Coupons({ data }: { data: AdminBilling }) {
  const t = useTranslations('adminBilling');
  const format = useFormat();
  const [adding, setAdding] = useState(false);
  const reload = useReload();
  const toggle = useMutation({ mutationFn: (c: AdminCoupon) => api(`/admin/billing/coupons/${c.id}`, { method: 'PATCH', body: { isActive: !c.isActive } }), onSettled: reload });
  return (
    <Card title={t('coupons')} action={<Button variant="secondary" size="sm" onClick={() => setAdding(true)}><Plus />{t('addCoupon')}</Button>}>
      <p className="-mt-2 mb-4 max-w-2xl text-sm text-muted">{t('couponsHint')}</p>
      {toggle.error && <ErrorNote error={toggle.error} />}
      <ul className="divide-y">
        {data.coupons.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 py-3.5 text-sm">
            <span className="flex w-48 items-center gap-2 font-semibold">{c.code}{!c.isActive && <Tag>{t('off')}</Tag>}</span><span className="w-20 tabular-nums">−{c.percent}%</span>
            <span className="min-w-40 flex-1 text-muted">{c.maxUses === null ? t('usedTimes', { count: c.uses }) : t('usedOf', { count: c.uses, max: c.maxUses })}{c.endsAt && `, ${t('until', { date: format.dayLong(c.endsAt) })}`}</span>
            <Button variant="secondary" size="sm" busy={toggle.isPending && toggle.variables.id === c.id} onClick={() => toggle.mutate(c)}>{t(c.isActive ? 'turnOff' : 'turnOn')}</Button>
          </li>
        ))}
      </ul>
      <Dialog open={adding} onOpenChange={setAdding} title={t('addCoupon')}>{adding && <CouponForm done={() => setAdding(false)} />}</Dialog>
    </Card>
  );
}
function CouponForm({ done }: { done: () => void }) {
  const t = useTranslations('adminBilling');
  const common = useTranslations('common');
  const reload = useReload();
  const f = useDraft({
    start: { code: '', percent: '', maxUses: '', endsOn: '' }, convert: (d) => ({ ...d, percent: toNumber(d.percent), maxUses: toNumber(d.maxUses), endsOn: d.endsOn || null }),
    schema: couponSchema, submit: async (body) => { await api<unknown>('/admin/billing/coupons', { method: 'POST', body }); }, onSuccess: async () => { await reload(); done(); },
  });
  return (
    <form method="post" onSubmit={f.submit} noValidate className="space-y-4">
      <div className="grid grid-cols-2 gap-3"><Field label={t('code')} autoComplete="off" {...f.field('code')} /><Field label={t('percent')} inputMode="numeric" {...f.field('percent')} /><Field label={t('maxUses')} inputMode="numeric" placeholder={t('unlimited')} {...f.field('maxUses')} /><Field label={t('endsOn')} type="date" {...f.field('endsOn')} /></div>
      {f.mutation.error && <ErrorNote error={f.mutation.error} />}
      <Button type="submit" busy={f.mutation.isPending}>{common('save')}</Button>
    </form>
  );
}
