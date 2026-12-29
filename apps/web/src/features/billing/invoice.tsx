'use client';
import type { InvoiceDetail, Party } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CircleCheck, LoaderCircle, Printer } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, Card, ErrorNote, PageTitle, Skeleton, TextArea } from '@/components/ui';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { InvoiceStatus } from './parts';

export function Invoice({ id }: { id: string }) {
  const t = useTranslations();
  const { org, can } = useWorkspace();
  const client = useQueryClient();
  const back = useSearchParams().get('paid') === '1';
  const [since] = useState(() => Date.now());
  // After a payment the gateway needs a moment. Its message and our own question race; whichever comes first counts.
  const { data: i, error, refetch } = useQuery({
    queryKey: ['org', org.id, 'invoice', id], enabled: can('billing.manage'), queryFn: () => (back ? api<InvoiceDetail>(`/billing/invoices/${id}/refresh`, { method: 'POST', org: org.id }) : api<InvoiceDetail>(`/billing/invoices/${id}`, { org: org.id })),
    refetchInterval: (q) => (back && q.state.data?.status === 'OPEN' && !q.state.data.problem ? (Date.now() - since < 90_000 ? 2500 : 15_000) : false),
  });
  const paid = back && i?.status === 'PAID';
  useEffect(() => { if (paid) for (const path of ['/billing/subscription', '/billing/credits', '/billing/invoices', 'transactions']) void client.invalidateQueries({ queryKey: ['org', org.id, path] }); }, [paid, client, org.id]);
  return (
    <>
      <Link href="/billing" className="mb-5 inline-flex min-h-8 items-center gap-1.5 text-sm font-medium text-muted hover:text-ink print:hidden"><ArrowLeft className="size-4" />{t('nav.billing')}</Link>
      {!can('billing.manage') && <p className="text-muted">{t('billing.ownersOnly')}</p>}
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!i && !error && can('billing.manage') && <Skeleton className="h-96 rounded-3xl" />}
      {i?.status === 'OPEN' && i.gateway !== 'MANUAL' && (i.problem
        ? <><PageTitle>{t('billing.checkingTitle')}</PageTitle><p className="max-w-xl text-muted">{t('billing.checkingBody')}</p></>
        : back ? <div role="status"><PageTitle>{t('billing.waitTitle')}</PageTitle><p className="flex max-w-xl items-start gap-3 text-muted"><LoaderCircle className="mt-1 size-5 shrink-0 animate-spin text-accent" />{t('billing.waitBody')}</p></div>
          : <><PageTitle>{t('billing.unpaidTitle')}</PageTitle><p className="text-muted">{t('billing.unpaidBody')}</p><Button asChild className="mt-5"><Link href="/billing/plans">{t('billing.plansAndCredits')}</Link></Button></>)}
      {i?.status === 'OPEN' && i.gateway === 'MANUAL' && <Transfer i={i} reload={() => refetch()} />}
      {i?.status === 'VOID' && <PageTitle>{t('billing.voidTitle')}</PageTitle>}
      {i?.number && (
        <>
          {paid && <p role="status" className="mb-5 flex items-start gap-3 rounded-3xl bg-fill p-5 font-semibold text-on-fill print:hidden"><CircleCheck className="size-6 shrink-0" />{i.kind === 'PLAN' ? t('billing.donePlan', { plan: t(`plans.${i.plan!}`) }) : t('billing.doneCredits', { credits: i.credits })}</p>}
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden"><h1 className="text-3xl font-extrabold tracking-tight">{i.number}</h1><Button variant="secondary" onClick={() => print()}><Printer />{t('billing.print')}</Button></div>
          <Paper i={i} />
        </>
      )}
    </>
  );
}

function Address({ p }: { p: Party }) {
  const t = useTranslations('billing');
  return <address className="mt-1 text-sm not-italic [overflow-wrap:anywhere]"><strong className="block text-base">{p.name}</strong>{[p.address, [p.city, p.country].filter(Boolean).join(', '), p.phone, p.email].filter(Boolean).map((l, n) => <span key={n} className="block whitespace-pre-line">{l}</span>)}{p.taxNumber && <span className="block">{t('vat', { number: p.taxNumber })}</span>}</address>;
}

/** Always black on white, like the printed page. */
function Paper({ i }: { i: InvoiceDetail }) {
  const t = useTranslations();
  const format = useFormat();
  const row = 'flex justify-between gap-6 py-2';
  return (
    <article data-theme="light" className="max-w-3xl rounded-3xl bg-bg p-6 text-ink sm:p-10 print:max-w-none print:rounded-none print:p-0">
      <header className="flex flex-wrap justify-between gap-6 border-b pb-6">
        <div>{i.seller.name ? <Address p={i.seller} /> : <strong className="text-xl">OmniAI</strong>}</div>
        <div className="sm:text-right"><p className="text-2xl font-extrabold tracking-tight">{t('billing.invoice')}</p><p className="tabular-nums">{i.number}</p><p className="text-sm text-muted">{format.dayLong(i.paidAt!)}</p></div>
      </header>
      <div className="py-6"><p className="text-sm text-muted">{t('billing.billedTo')}</p><Address p={i.buyer} /></div>
      <div className="border-t pt-2 text-sm">
        <div className={row}><span><span className="font-medium">{i.kind === 'PLAN' ? t('billing.planLine', { plan: t(`plans.${i.plan!}`) }) : t('billing.creditsLine', { credits: format.number(i.credits) })}</span>{i.periodStart && i.periodEnd && <span className="block text-muted">{format.dayLong(i.periodStart)} – {format.dayLong(i.periodEnd)}</span>}</span><span className="tabular-nums">{format.money(i.listCents, i.currency)}</span></div>
        {i.listCents !== i.totalCents && <div className={row}><span>{t('billing.discount', { code: i.coupon ?? '' })}</span><span className="tabular-nums">−{format.money(i.listCents - i.totalCents, i.currency)}</span></div>}
        <div className={`${row} mt-2 border-t pt-4 text-lg font-bold`}><span>{t('billing.total')}</span><span className="tabular-nums">{format.money(i.totalCents, i.currency)}</span></div>
        {i.taxPercent > 0 && <div className={`${row} text-muted`}><span>{t('billing.taxInside', { percent: i.taxPercent })}</span><span className="tabular-nums">{format.money(i.taxCents, i.currency)}</span></div>}
      </div>
      <p className="mt-6 text-sm text-muted">{i.status === 'REFUNDED' ? t('billing.wasRefunded') : t('billing.wasPaid', { way: t(`billing.ways.${i.gateway as 'STRIPE'}`), date: format.dayLong(i.paidAt!) })}</p>
      {i.gateway === 'PADDLE' && <p className="mt-2 text-sm text-muted">{t('billing.paddleSells')}</p>}
    </article>
  );
}

function Transfer({ i, reload }: { i: InvoiceDetail; reload: () => Promise<unknown> }) {
  const t = useTranslations();
  const format = useFormat();
  const router = useRouter();
  const client = useQueryClient();
  const { org } = useWorkspace();
  const [note, setNote] = useState('');
  const claim = useMutation({ mutationFn: () => api(`/billing/invoices/${i.id}/claim`, { method: 'PATCH', org: org.id, body: { note } }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['org', org.id, '/billing/invoices'] }); return reload(); } });
  const withdraw = useMutation({ mutationFn: () => api(`/billing/invoices/${i.id}/withdraw`, { method: 'POST', org: org.id }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['org', org.id, '/billing/invoices'] }); router.push('/billing'); } });
  return (
    <>
      <PageTitle action={<InvoiceStatus invoice={i} />}>{t('billing.transferTitle')}</PageTitle>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <dl className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div><dt className="text-sm text-muted">{t('billing.toPay')}</dt><dd className="text-3xl font-extrabold tracking-tight tabular-nums">{format.money(i.totalCents, i.currency)}</dd><dd className="text-sm text-muted">{i.kind === 'PLAN' ? t('billing.planLine', { plan: t(`plans.${i.plan!}`) }) : t('billing.creditsLine', { credits: format.number(i.credits) })}</dd></div>
            <div><dt className="text-sm text-muted">{t('billing.reference')}</dt><dd className="select-all text-2xl font-bold tabular-nums text-accent">{i.reference}</dd><dd className="text-sm text-muted">{t('billing.referenceHint')}</dd></div>
          </dl>
          <h2 className="mt-7 text-sm text-muted">{t('billing.bankDetails')}</h2>
          <p className="mt-1.5 whitespace-pre-line rounded-2xl bg-raised p-4 font-medium leading-relaxed">{i.bankDetails || t('billing.noBank')}</p>
        </Card>
        <Card title={t(i.claimedAt ? 'billing.claimedTitle' : 'billing.claimTitle')} className="lg:col-span-2">
          {i.claimedAt ? <p className="text-sm text-muted">{t('billing.claimedBody')}</p> : (
            <form method="post" onSubmit={(e) => { e.preventDefault(); if (note.trim()) claim.mutate(); }} className="space-y-4">
              <TextArea label={t('billing.claimNote')} hint={t('billing.claimHint')} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
              {(claim.error ?? withdraw.error) && <ErrorNote error={claim.error ?? withdraw.error} />}
              <div className="flex flex-wrap gap-2"><Button type="submit" disabled={!note.trim()} busy={claim.isPending}>{t('billing.claim')}</Button><Button variant="ghost" busy={withdraw.isPending} onClick={() => withdraw.mutate()}>{t('billing.withdraw')}</Button></div>
            </form>
          )}
        </Card>
      </div>
    </>
  );
}
