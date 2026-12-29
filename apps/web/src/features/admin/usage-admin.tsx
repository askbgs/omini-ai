'use client';
import type { AdminUsage } from '@omniai/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Card, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { Bars } from '@/features/billing/bars';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

export function UsageAdmin() {
  const t = useTranslations('adminUsage');
  const billing = useTranslations('billing');
  const format = useFormat();
  const [days, setDays] = useState(30);
  const { data: u, error, refetch } = useQuery({ queryKey: ['admin', 'usage', days], queryFn: () => api<AdminUsage>(`/admin/usage?days=${days}`), placeholderData: (d) => d });
  const usd = (n: number) => `$${n.toFixed(n > 0 && n < 1 ? 3 : 2)}`, credits = (n: number) => format.number(Math.round(n)), worth = u ? u.credits / u.creditsPerUsd : 0;
  const head = 'text-left text-muted', cells = '[&>td]:py-3 [&>td+td]:text-right [&>td+td]:tabular-nums';
  const table = (title: string, columns: string[], rows: { key: string; cells: string[] }[]) => (
    <Card title={title}><div className="overflow-x-auto"><table className="w-full min-w-[22rem] text-sm"><thead className={head}><tr className="border-b [&>th]:pb-2 [&>th]:font-medium [&>th+th]:text-right">{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody className="divide-y">{rows.map((r) => <tr key={r.key} className={cells}>{r.cells.map((c, i) => <td key={i} className={i ? undefined : 'pr-4 [overflow-wrap:anywhere]'}>{c}</td>)}</tr>)}</tbody></table></div></Card>
  );
  return (
    <>
      <PageTitle action={<div role="group" aria-label={billing('period')} className="flex gap-1">{[7, 30, 90].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={cn('min-h-10 whitespace-nowrap rounded-xl px-4 text-sm font-medium', days === d ? 'bg-fill text-on-fill' : 'text-muted hover:text-ink')}>{billing('lastDays', { n: d })}</button>)}</div>}>{t('title')}</PageTitle>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!u && !error && <Skeleton className="h-96 rounded-3xl" />}
      {u && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="lg:col-span-2">
            <dl className="grid grid-cols-2 gap-6 lg:grid-cols-4">{([['cost', usd(u.costUsd), t('costBody')], ['charged', credits(u.credits), t('chargedBody', { usd: usd(worth) })], ['requests', format.number(u.requests), ''], ['failed', u.requests ? `${((u.failed * 100) / u.requests).toFixed(1)}%` : '0%', t('failedBody', { count: u.failed })]] as const).map(([k, v, more]) => <div key={k}><dt className="text-sm text-muted">{t(k)}</dt><dd className="text-3xl font-extrabold tracking-tight tabular-nums">{v}</dd>{more && <dd className="mt-1 text-sm text-muted">{more}</dd>}</div>)}</dl>
          </Card>
          <Card title={t('costByDay')}><Bars label={t('cost')} points={u.days.map((d) => ({ key: d.date, value: d.costUsd, name: format.dayShort(`${d.date}T06:00:00Z`) }))} show={usd} /></Card>
          <Card title={t('creditsByDay')}><Bars label={t('charged')} points={u.days.map((d) => ({ key: d.date, value: d.credits, name: format.dayShort(`${d.date}T06:00:00Z`) }))} show={credits} /></Card>
          {table(t('byWorkspace'), [t('workspace'), t('charged'), t('cost')], u.byWorkspace.map((w) => ({ key: w.id, cells: [w.name, credits(w.credits), usd(w.costUsd)] })))}
          {table(t('byArea'), [t('area'), t('charged'), t('cost')], u.byModule.map((m) => ({ key: m.module, cells: [billing.has(`modules.${m.module}` as 'modules.chat') ? billing(`modules.${m.module}` as 'modules.chat') : m.module, credits(m.credits), usd(m.costUsd)] })))}
          <div className="lg:col-span-2">{table(t('byModel'), [t('model'), t('requests'), t('failed'), t('charged'), t('cost')], u.byModel.map((m) => ({ key: m.model, cells: [m.model, format.number(m.requests), format.number(m.failed), credits(m.credits), usd(m.costUsd)] })))}</div>
        </div>
      )}
    </>
  );
}
