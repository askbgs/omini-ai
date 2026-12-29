'use client';
import type { CreditBalance, CreditTransactionItem, InvoiceItem, Page, PlanItem, SubscriptionItem, UsageReport } from '@omniai/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, CircleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Card, ConfirmDialog, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Bars } from './bars';
import { InvoiceStatus } from './parts';

export function BillingOverview() {
  const t = useTranslations();
  const { can } = useWorkspace();
  if (!can('billing.read')) return <><PageTitle>{t('nav.billing')}</PageTitle><p className="text-muted">{t('billing.noAccess')}</p></>;
  return (
    <>
      <PageTitle action={can('billing.manage') && <Button asChild><Link href="/billing/plans">{t('billing.plansAndCredits')}</Link></Button>}>{t('nav.billing')}</PageTitle>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3"><Plan /></div>
        <div className="lg:col-span-2"><Credits /></div>
        <div className="lg:col-span-5"><Usage /></div>
        {can('billing.manage') && <div className="lg:col-span-5"><Invoices /></div>}
        <div className="lg:col-span-5"><History /></div>
      </div>
    </>
  );
}

function Plan() {
  const t = useTranslations();
  const format = useFormat();
  const { org, can } = useWorkspace();
  const client = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const { data: s, error, refetch } = useOrgQuery<SubscriptionItem>('/billing/subscription');
  const plans = useOrgQuery<PlanItem[]>('/billing/plans');
  const cancel = useMutation({ mutationFn: () => api('/billing/cancel', { method: 'POST', org: org.id }), onSettled: () => { setCancelling(false); return client.invalidateQueries({ queryKey: ['org', org.id] }); } });
  const portal = useMutation({ mutationFn: () => api<{ url: string }>('/billing/portal', { method: 'POST', org: org.id }), onSuccess: ({ url }) => location.assign(url) });
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  if (!s) return <Skeleton className="h-72 rounded-3xl" />;
  const p = plans.data?.find((x) => x.key === s.plan), day = s.currentPeriodEnd && format.dayLong(s.currentPeriodEnd), paid = s.gateway && s.gateway !== 'GIFT' && s.status !== 'CANCELLED';
  const state = s.status === 'TRIAL' ? 'trial' : s.status === 'CANCELLED' ? 'cancelled' : s.status === 'PAST_DUE' ? 'late' : s.gateway === 'GIFT' ? 'gift' : s.gateway === 'MANUAL' ? 'manual' : s.gateway ? 'renews' : day ? 'free' : 'freeOnce';
  const limits = p && ([['members', s.usage.members, p.maxMembers], ['agents', s.usage.agents, p.maxAgents], ['workflows', s.usage.workflows, p.maxWorkflows], ['whatsapp', s.usage.whatsapp, p.maxWhatsapp]] as const);
  return (
    <Card className="flex h-full flex-col">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
        <div><p className="text-sm text-muted">{t('billing.current')}</p><p className="text-3xl font-extrabold tracking-tight">{t(`plans.${s.plan}`)}</p></div>
        {!!s.priceCents && s.currency && <p className="text-right"><span className="text-2xl font-bold tabular-nums">{format.money(s.priceCents, s.currency)}</span><span className="block text-sm text-muted">{t('billing.aMonth')}</span></p>}
      </div>
      {s.status === 'PAST_DUE'
        ? <p role="alert" className="mt-4 flex gap-2.5 rounded-xl bg-bad/10 p-3 text-sm"><CircleAlert className="size-5 shrink-0 text-bad" />{t('billing.state.late')}</p>
        : <p className="mt-3 text-sm text-muted">{t(`billing.state.${state}`, { date: day ?? '' })}</p>}
      <ul className="mt-6 grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
        {limits?.map(([k, used, max]) => (
          <li key={k} className="text-sm">
            <div className="flex justify-between gap-3"><span className="text-muted">{t(`billing.limit.${k}`)}</span><span className="font-semibold tabular-nums">{max === null ? format.number(used) : t('billing.of', { used: format.number(used), max: format.number(max) })}</span></div>
            {max !== null && <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised"><div className={cn('h-full rounded-full', used > max ? 'bg-bad' : 'bg-fill')} style={{ width: `${max ? Math.min(100, (used * 100) / max) : 0}%` }} /></div>}
          </li>
        ))}
      </ul>
      {(cancel.error ?? portal.error) && <div className="mt-4"><ErrorNote error={cancel.error ?? portal.error} /></div>}
      {can('billing.manage') && (
        <div className="mt-auto flex flex-wrap gap-2 pt-6">
          <Button asChild variant="secondary"><Link href="/billing/plans">{t(s.plan === 'FREE' ? 'billing.choose' : s.status === 'CANCELLED' ? 'billing.again' : 'billing.change')}</Link></Button>
          {(s.gateway === 'STRIPE' || s.gateway === 'PADDLE') && <Button variant="secondary" busy={portal.isPending} onClick={() => portal.mutate()}>{t('billing.card')}</Button>}
          {(paid || s.status === 'TRIAL') && <Button variant="ghost" onClick={() => setCancelling(true)}>{t(s.status === 'TRIAL' ? 'billing.endTrial' : 'billing.cancel')}</Button>}
        </div>
      )}
      <ConfirmDialog open={cancelling} onOpenChange={setCancelling} busy={cancel.isPending} onConfirm={() => cancel.mutate()} title={t(s.status === 'TRIAL' ? 'billing.endTrial' : 'billing.cancelTitle')} body={s.status === 'ACTIVE' ? t('billing.cancelBody', { date: day ?? '' }) : t('billing.cancelNow')} action={t(s.status === 'TRIAL' ? 'billing.endTrial' : 'billing.cancel')} />
    </Card>
  );
}

function Credits() {
  const t = useTranslations('billing');
  const format = useFormat();
  const { can } = useWorkspace();
  const { data: c, error, refetch } = useOrgQuery<CreditBalance>('/billing/credits');
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  if (!c) return <Skeleton className="h-72 rounded-3xl" />;
  const plan = Math.min(c.plan, c.available), kept = Math.max(0, c.available - plan);
  return (
    <Card className="flex h-full flex-col">
      <p className="text-sm text-muted">{t('available')}</p>
      <p className="text-5xl font-extrabold tracking-tight tabular-nums">{format.number(Math.floor(c.available * 10) / 10)}</p>
      <dl className="mt-5 space-y-3 text-sm">
        {([['fromPlan', plan], ['kept', kept], ['reserved', c.reserved]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-muted">{t(k)}</dt><dd className="font-semibold tabular-nums">{format.number(Math.round(v * 10) / 10)}</dd></div>)}
      </dl>
      <p className="mt-4 text-sm text-muted">{t('creditsHint')}</p>
      {can('billing.manage') && <div className="mt-auto pt-6"><Button asChild variant="secondary"><Link href="/billing/plans#credits">{t('buyCredits')}</Link></Button></div>}
    </Card>
  );
}

function Usage() {
  const t = useTranslations('billing');
  const format = useFormat();
  const [days, setDays] = useState(30);
  const { data: u, error, refetch } = useOrgQuery<UsageReport>(`/billing/usage?days=${days}`, { placeholderData: (d) => d });
  const total = u?.days.reduce((n, d) => n + d.credits, 0) ?? 0;
  return (
    <Card title={t('usage')} action={<div role="group" aria-label={t('period')} className="flex gap-1">{[7, 30, 90].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={cn('min-h-9 whitespace-nowrap rounded-xl px-3 text-sm font-medium', days === d ? 'bg-raised' : 'text-muted hover:text-ink')}>{t('lastDays', { n: d })}</button>)}</div>}>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!u && !error && <Skeleton className="h-60" />}
      {u && total === 0 && <p className="text-sm text-muted">{t('noUsage')}</p>}
      {u && total > 0 && (
        <div className="grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-3">
          <div className="lg:col-span-2"><Bars label={t('usedCredits')} points={u.days.map((d) => ({ key: d.date, value: d.credits, name: format.dayShort(`${d.date}T06:00:00Z`) }))} show={(n) => format.number(Math.round(n * 10) / 10)} /></div>
          <div>
            <h3 className="mb-3 text-sm font-semibold">{t('byArea')}</h3>
            <dl className="space-y-3 text-sm">
              {u.byModule.map((m) => (
                <div key={m.module}><div className="flex justify-between gap-4"><dt>{t.has(`modules.${m.module}` as 'modules.chat') ? t(`modules.${m.module}` as 'modules.chat') : m.module}</dt><dd className="tabular-nums text-muted">{format.number(Math.round(m.credits * 10) / 10)}</dd></div><div aria-hidden className="mt-1.5 h-1.5 rounded-full bg-raised"><div className="h-full rounded-full bg-fill" style={{ width: `${(m.credits * 100) / (u.byModule[0]!.credits || 1)}%` }} /></div></div>
              ))}
            </dl>
          </div>
          <details className="lg:col-span-3">
            <summary className="cursor-pointer text-sm font-medium text-muted hover:text-ink">{t('byModel')}</summary>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[30rem] text-sm">
                <thead className="text-left text-muted"><tr className="border-b [&>th]:pb-2 [&>th]:font-medium"><th>{t('model')}</th><th className="text-right">{t('replies')}</th><th className="text-right">{t('tokens')}</th><th className="text-right">{t('amount')}</th></tr></thead>
                <tbody className="divide-y">{u.byModel.map((r) => <tr key={r.model} className="tabular-nums [&>td]:py-3 [&>td+td]:text-right"><td>{r.model}</td><td>{format.number(r.requests)}</td><td className="text-muted">{format.number(r.inputTokens)} / {format.number(r.outputTokens)}</td><td className="font-medium">{format.number(r.credits)}</td></tr>)}</tbody>
              </table>
            </div>
          </details>
        </div>
      )}
    </Card>
  );
}

function Invoices() {
  const t = useTranslations();
  const format = useFormat();
  const { data, error, refetch } = useOrgQuery<InvoiceItem[]>('/billing/invoices');
  return (
    <Card title={t('billing.invoices')}>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-16" />}
      {data?.length === 0 && <p className="text-sm text-muted">{t('billing.noInvoices')}</p>}
      <ul className="-mx-3">
        {data?.map((i) => (
          <li key={i.id}><Link href={`/billing/invoices/${i.id}`} className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-2xl p-3 text-sm hover:bg-raised">
            <span className="w-36 font-medium tabular-nums">{i.number ?? i.reference}</span>
            <span className="order-last w-full text-muted sm:order-none sm:w-auto sm:flex-1">{i.kind === 'PLAN' ? t('billing.planLine', { plan: t(`plans.${i.plan!}`) }) : t('billing.creditsLine', { credits: format.number(i.credits) })}<span className="sm:hidden">, {format.dayShort(i.paidAt ?? i.createdAt)}</span></span>
            <span className="hidden text-muted sm:block">{format.dayLong(i.paidAt ?? i.createdAt)}</span>
            <InvoiceStatus invoice={i} />
            <span className="ml-auto text-right font-semibold tabular-nums sm:ml-0 sm:w-28">{format.money(i.totalCents, i.currency)}</span>
            <ChevronRight aria-hidden className="size-4 text-muted max-sm:hidden" />
          </Link></li>
        ))}
      </ul>
    </Card>
  );
}

function History() {
  const t = useTranslations();
  const format = useFormat();
  const { org } = useWorkspace();
  const q = useInfiniteQuery({
    queryKey: ['org', org.id, 'transactions'], initialPageParam: '',
    queryFn: ({ pageParam }) => api<Page<CreditTransactionItem>>(`/billing/transactions?limit=20${pageParam && `&cursor=${pageParam}`}`, { org: org.id }), getNextPageParam: (last) => last.nextCursor,
  });
  const rows = q.data?.pages.flatMap((p) => p.items);
  return (
    <Card title={t('billing.history')}>
      {q.error && <ErrorNote error={q.error} onRetry={() => void q.refetch()} />}
      {q.isPending && <Skeleton className="h-24" />}
      {rows?.length === 0 && <p className="text-sm text-muted">{t('billing.empty')}</p>}
      {!!rows?.length && (
        <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
          <table className="w-full min-w-[30rem] text-sm">
            <thead className="text-left text-muted"><tr className="border-b [&>th]:pb-2 [&>th]:font-medium"><th>{t('billing.date')}</th><th>{t('billing.type')}</th><th className="text-right">{t('billing.amount')}</th><th className="text-right">{t('billing.after')}</th></tr></thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.id} className="[&>td]:py-3">
                  <td className="text-muted">{format.date(r.createdAt)}</td>
                  <td>{t(`billing.types.${r.type}` as 'billing.types.USAGE_REFUND')}</td>
                  <td className={cn('text-right font-medium tabular-nums', r.amount > 0 && 'text-good')}>{format.signed(r.amount)}</td>
                  <td className="text-right tabular-nums">{format.number(r.balanceAfter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage && <Button variant="secondary" className="mt-4" busy={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t('common.loadMore')}</Button>}
    </Card>
  );
}
