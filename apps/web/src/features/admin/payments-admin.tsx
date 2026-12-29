'use client';
import type { AdminPayment, PlanKey } from '@omniai/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button, CheckRow, controlStyles, Dialog, ErrorNote, Field, PageTitle, Skeleton } from '@/components/ui';
import { Tag } from '@/features/billing/parts';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

const FILTERS = ['all', 'waiting', 'problems'] as const;
type Filter = (typeof FILTERS)[number];
type List = { items: AdminPayment[]; nextCursor: string | null; issues: { what: string; error: string; at: string }[] };
const TONE = { SUCCEEDED: 'good', FAILED: 'plain', REFUNDED: 'plain', CHARGEBACK: 'bad', REVIEW: 'bad', WAITING: 'warn' } as const;

export function PaymentsAdmin() {
  const t = useTranslations();
  const format = useFormat();
  const wanted = useSearchParams().get('filter');
  const [filter, setFilter] = useState<Filter>(FILTERS.find((f) => f === wanted) ?? 'all');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<AdminPayment | null>(null);
  const list = useInfiniteQuery({ queryKey: ['admin', 'payments', filter, q], initialPageParam: '', queryFn: ({ pageParam }) => api<List>(`/admin/billing/payments?filter=${filter}&q=${encodeURIComponent(q)}${pageParam && `&cursor=${pageParam}`}`), getNextPageParam: (l) => l.nextCursor });
  const rows = list.data?.pages.flatMap((p) => p.items), issues = list.data?.pages[0]?.issues ?? [];
  const what = (p: AdminPayment) => (!p.what ? '' : /^\d/.test(p.what) ? t('billing.creditsLine', { credits: format.number(Number(p.what)) }) : t('billing.planLine', { plan: t(`plans.${p.what as PlanKey}`) }));
  return (
    <>
      <PageTitle>{t('adminPayments.title')}</PageTitle>
      <p className="-mt-4 mb-6 text-muted">{t('admin.scope')}</p>
      <div className="mb-5 flex flex-wrap gap-3">
        <div role="group" aria-label={t('adminPayments.show')} className="flex flex-wrap gap-1.5">{FILTERS.map((f) => <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={cn('min-h-10 rounded-xl px-4 text-sm font-medium', filter === f ? 'bg-fill text-on-fill' : 'bg-panel text-muted hover:text-ink')}>{t(`adminPayments.filter.${f}`)}</button>)}</div>
        <form role="search" className="min-w-60 flex-1 sm:max-w-sm" onSubmit={(e) => { e.preventDefault(); setQ(typed.trim()); }}><input type="search" aria-label={t('adminPayments.search')} placeholder={t('adminPayments.search')} value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value) setQ(''); }} className={controlStyles} /></form>
      </div>
      {list.error && <ErrorNote error={list.error} onRetry={() => void list.refetch()} />}
      {list.isPending && <Skeleton className="h-60 rounded-3xl" />}
      {issues.length > 0 && <section className="mb-4 rounded-3xl bg-bad/10 p-5 text-sm"><h2 className="font-semibold">{t('adminPayments.issues')}</h2><p className="text-muted">{t('adminPayments.issuesBody')}</p><ul className="mt-3 space-y-1.5">{issues.map((i, n) => <li key={n} className="[overflow-wrap:anywhere]"><span className="font-medium">{i.what}</span>, {format.date(i.at)}: {i.error}</li>)}</ul></section>}
      {rows?.length === 0 && <p className="text-muted">{t(`adminPayments.none.${filter}`)}</p>}
      {!!rows?.length && (
        <ul className="divide-y rounded-3xl bg-panel px-3 py-2 sm:px-4">
          {rows.map((p) => (
            <li key={p.id}><button type="button" onClick={() => setOpen(p)} className="grid w-full grid-cols-[1fr_auto] items-center gap-x-6 gap-y-1 rounded-2xl p-3 text-left text-sm hover:bg-raised md:grid-cols-[1.4fr_1.2fr_1fr_8rem_8rem]">
              <span className="min-w-0"><span className="block truncate font-semibold">{p.workspace}</span><span className="text-muted">{format.date(p.at)}</span></span>
              <span className="text-right font-semibold tabular-nums md:order-last">{format.money(p.amountCents, p.currency)}</span>
              <span className="text-muted">{what(p) || '–'}</span><span className="text-muted max-md:hidden">{t(`billing.ways.${p.gateway as 'STRIPE'}`)}</span><span className="max-md:text-right"><Tag tone={p.refundAsked ? 'warn' : TONE[p.status]}>{t(p.refundAsked ? 'adminPayments.refundWaits' : `adminPayments.state.${p.status}`)}</Tag></span>
            </button></li>
          ))}
        </ul>
      )}
      {list.hasNextPage && <Button variant="secondary" className="mt-4" busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{t('common.loadMore')}</Button>}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open?.workspace ?? ''}>{open && <Details p={open} what={what(open)} done={() => setOpen(null)} />}</Dialog>
    </>
  );
}

function Details({ p, what, done }: { p: AdminPayment; what: string; done: () => void }) {
  const t = useTranslations();
  const format = useFormat();
  const client = useQueryClient();
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<'refund' | 'settle' | null>(null);
  const [take, setTake] = useState(true);
  const [outside, setOutside] = useState(p.gateway === 'MANUAL');
  const send = useMutation({ mutationFn: ({ path, body }: { path: string; body: object }) => api(`/admin/billing/${path}`, { method: 'POST', body }), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['admin'] }); done(); } });
  const rows = [[t('adminPayments.amount'), format.money(p.amountCents, p.currency)], [t('adminPayments.for'), what], [t('adminPayments.way'), t(`billing.ways.${p.gateway as 'STRIPE'}`)], [t('billing.invoice'), p.number], [t('billing.reference'), p.reference], [t('adminPayments.at'), format.date(p.at)], [t(p.type === 'order' ? 'adminPayments.customerSays' : 'adminPayments.note'), p.note]].filter((r) => r[1]);
  return (
    <div className="space-y-5">
      <dl className="space-y-2 text-sm">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-6"><dt className="shrink-0 text-muted">{k}</dt><dd className="text-right font-medium [overflow-wrap:anywhere]">{v}</dd></div>)}</dl>
      {send.error && <ErrorNote error={send.error} />}
      {p.refundAsked && <p role="status" className="text-sm text-muted">{t('adminPayments.refundAsked')}</p>}
      {p.type === 'order' && <>
        <p className="text-sm text-muted">{t('adminPayments.decideHint')}</p>
        <div className="flex flex-wrap gap-2"><Button busy={send.isPending} onClick={() => send.mutate({ path: `orders/${p.id}/decide`, body: { approve: true } })}>{t('adminPayments.arrived')}</Button><Button variant="danger" busy={send.isPending} onClick={() => send.mutate({ path: `orders/${p.id}/decide`, body: { approve: false } })}>{t('adminPayments.notArrived')}</Button></div>
      </>}
      {p.type === 'payment' && !mode && <div className="flex flex-wrap gap-2">{(p.status === 'REVIEW' || p.status === 'CHARGEBACK') && <Button onClick={() => setMode('settle')}>{t('adminPayments.settle')}</Button>}{p.canRefund && <Button variant="danger" onClick={() => setMode('refund')}>{t('adminPayments.refund')}</Button>}</div>}
      {mode === 'settle' && <form method="post" className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (note.trim()) send.mutate({ path: `payments/${p.id}/settle`, body: { note } }); }}><Field label={t('adminPayments.settleNote')} hint={t('adminPayments.settleHint')} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /><Button type="submit" disabled={!note.trim()} busy={send.isPending}>{t('adminPayments.settle')}</Button></form>}
      {mode === 'refund' && (
        <form method="post" className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (note.trim()) send.mutate({ path: `payments/${p.id}/refund`, body: { reason: note, takeCredits: take, outside } }); }}>
          <Field label={t('adminPayments.reason')} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          <div className="-mx-3">{p.status === 'SUCCEEDED' && <CheckRow title={t('adminPayments.take')} body={t('adminPayments.takeBody')} checked={take} onChange={(e) => setTake(e.target.checked)} />}<CheckRow title={t('adminPayments.outside')} body={t(p.gateway === 'MANUAL' ? 'adminPayments.outsideBank' : 'adminPayments.outsideBody')} checked={outside} disabled={p.gateway === 'MANUAL'} onChange={(e) => setOutside(e.target.checked)} /></div>
          <Button type="submit" variant="danger" disabled={!note.trim()} busy={send.isPending}>{t('adminPayments.refundNow', { amount: format.money(p.amountCents, p.currency) })}</Button>
        </form>
      )}
    </div>
  );
}
