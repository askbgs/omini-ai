'use client';
import type { AdminHealth, IncidentItem } from '@omniai/shared';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Card, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { Bars } from '@/features/billing/bars';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';

const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${(n / 1e6).toFixed(1)} MB`);
const speed = (ms: number | null) => (ms === null ? '–' : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);
const share = (part: number, all: number) => `${all ? ((part * 100) / all).toFixed(1) : '0'}%`;

export function HealthAdmin() {
  const t = useTranslations('adminHealth');
  const errors = useTranslations('errors');
  const queue = useTranslations('adminJobs.queue');
  const format = useFormat();
  const { data: h, error, refetch } = useQuery({ queryKey: ['admin', 'health'], queryFn: () => api<AdminHealth>('/admin/health'), refetchInterval: 30_000 });
  if (!h) return <><PageTitle>{t('title')}</PageTitle>{error ? <ErrorNote error={error} onRetry={() => void refetch()} /> : <Skeleton className="h-96 rounded-3xl" />}</>;
  const open = h.incidents.filter((i) => !i.closedAt), past = h.incidents.filter((i) => i.closedAt);
  const say = (i: IncidentItem) => {
    const d = i.detail, code = String(d.code ?? '');
    return t(`what.${i.what}`, { ...d, names: String(d.names ?? '').split(', ').map((n) => (queue.has(n as 'email') ? queue(n as 'email') : n)).join(', '), code: errors.has(code as 'INTERNAL') ? errors(code as 'INTERNAL') : code } as never);
  };
  const facts = (list: [string, ReactNode, string?][]) => <dl className="grid grid-cols-2 gap-6 lg:grid-cols-4">{list.map(([k, v, more]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="text-3xl font-extrabold tracking-tight tabular-nums">{v}</dd>{more && <dd className="mt-1 text-sm text-muted">{more}</dd>}</div>)}</dl>;
  const table = (columns: string[], rows: { key: string; cells: string[] }[]) => <div className="overflow-x-auto"><table className="w-full min-w-[24rem] text-sm"><thead className="text-left text-muted"><tr className="border-b [&>th]:pb-2 [&>th]:font-medium [&>th+th]:pl-4 [&>th+th]:text-right">{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody className="divide-y">{rows.map((r) => <tr key={r.key} className="[&>td]:py-3 [&>td+td]:pl-4 [&>td+td]:text-right [&>td+td]:tabular-nums">{r.cells.map((c, i) => <td key={i} className={i ? 'whitespace-nowrap' : '[overflow-wrap:anywhere]'}>{c}</td>)}</tr>)}</tbody></table></div>;
  return (
    <>
      <PageTitle>{t('title')}</PageTitle>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          {open.length ? (
            <ul className="space-y-3">{open.map((i) => <li key={i.id} className="flex gap-4 rounded-2xl bg-bad/10 p-4"><TriangleAlert aria-hidden className="mt-0.5 size-6 shrink-0 text-bad" /><div className="min-w-0"><p className="text-lg font-bold [overflow-wrap:anywhere]">{say(i)}</p><p className="text-sm text-muted">{t(`help.${i.what}`)}</p><p className="mt-1 text-sm text-muted">{t('since', { when: format.ago(i.openedAt) })}</p></div></li>)}</ul>
          ) : <p className="flex items-center gap-3 text-lg font-bold"><CircleCheck aria-hidden className="size-7 text-good" />{t('fine')}</p>}
          {past.length > 0 && <details className="mt-4 text-sm"><summary className="cursor-pointer text-muted hover:text-ink">{t('past')}</summary><ul className="mt-2 divide-y">{past.map((i) => <li key={i.id} className="flex flex-wrap justify-between gap-x-6 py-2.5"><span className="[overflow-wrap:anywhere]">{say(i)}</span><span className="text-muted">{t('lasted', { from: format.date(i.openedAt), minutes: Math.max(1, Math.round((Date.parse(i.closedAt!) - Date.parse(i.openedAt)) / 60_000)) })}</span></li>)}</ul></details>}
        </Card>
        <Card title={t('backup')} className="lg:col-span-2">
          {!h.storage ? <p className="text-sm text-muted">{t('noStorage')}</p> : h.backup ? <p className="text-sm">{t('lastBackup', { when: format.date(h.backup.at), size: size(h.backup.bytes), tables: h.backup.tables })}</p> : <p className="text-sm text-muted">{t('noBackup')}</p>}
          {h.backupError && <p role="alert" className="mt-2 text-sm font-medium text-bad [overflow-wrap:anywhere]">{t('backupFailed', { when: format.date(h.backupError.at), message: h.backupError.message })}</p>}
        </Card>
        <Card title={t('api')} className="lg:col-span-2">
          {facts([[t('requests'), format.number(h.api.requests)], [t('failed'), share(h.api.failed, h.api.requests), t('failedMore', { count: h.api.failed })], [t('half'), speed(h.api.p50), t('orLess')], [t('most'), speed(h.api.p95), t('orLess')]])}
        </Card>
        <Card title={t('byHour')}><Bars label={t('requests')} points={h.api.hours.map((x) => ({ key: x.at, value: x.requests, name: format.time(x.at) }))} show={(n) => format.number(n)} whole /></Card>
        <Card title={t('slowest')}>{h.api.slowest.length ? table([t('route'), t('requests'), t('most')], h.api.slowest.map((r) => ({ key: r.route, cells: [r.route, format.number(r.requests), speed(r.p95)] }))) : <p className="text-sm text-muted">{t('nothingYet')}</p>}</Card>
        <Card title={t('ai')} className="lg:col-span-2">{h.ai.length ? table([t('model'), t('requests'), t('failed'), t('firstWord'), t('mostDone')], h.ai.map((a) => ({ key: a.model, cells: [a.model, format.number(a.requests), share(a.failed, a.requests), speed(a.firstWordMs), speed(a.p95Ms)] }))) : <p className="text-sm text-muted">{t('nothingYet')}</p>}</Card>
        <Card title={t('workflows')}>{h.workflows.runs ? <p className="text-sm">{t('workflowsBody', { runs: h.workflows.runs, failed: h.workflows.failed, seconds: format.number(h.workflows.p95Sec ?? 0) })}</p> : <p className="text-sm text-muted">{t('nothingYet')}</p>}</Card>
        <Card title={t('database')}>
          <p className="mb-3 text-sm text-muted">{t('databaseBody', { size: size(h.database.bytes), used: h.database.connections, max: h.database.maxConnections })}</p>
          {table([t('table'), t('size')], h.database.tables.map((x) => ({ key: x.name, cells: [x.name, size(x.bytes)] })))}
        </Card>
      </div>
      {h.version && <p className="mt-5 text-sm text-muted">{t('version', { version: h.version })}</p>}
    </>
  );
}
