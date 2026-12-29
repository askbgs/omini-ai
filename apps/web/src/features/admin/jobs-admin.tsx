'use client';
import type { AdminJobs } from '@omniai/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Card, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

export function JobsAdmin() {
  const t = useTranslations('adminJobs');
  const errors = useTranslations('errors');
  const format = useFormat();
  const { data: j, error, refetch } = useQuery({ queryKey: ['admin', 'jobs'], queryFn: () => api<AdminJobs>('/admin/jobs'), refetchInterval: 15_000 });
  const area = (a: string) => (t.has(`queue.${a}` as 'queue.email') ? t(`queue.${a}` as 'queue.email') : a);
  const dot = (ok: boolean) => <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', ok ? 'bg-good' : 'bg-bad')} />;
  return (
    <>
      <PageTitle>{t('title')}</PageTitle>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!j && !error && <Skeleton className="h-96 rounded-3xl" />}
      {j && (
        <div className="space-y-4">
          <Card title={t('queues')} action={<div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">{([['database', j.database], ['redis', j.redis]] as const).map(([k, ms]) => <span key={k} className="flex items-center gap-2">{dot(ms !== null)}{t(k)} <span className="tabular-nums text-muted">{ms === null ? t('away') : `${ms} ms`}</span></span>)}</div>}>
            <p className="-mt-2 mb-4 max-w-prose text-sm text-muted">{t('queuesBody')}</p>
            <div className="overflow-x-auto"><table className="w-full min-w-[36rem] text-sm">
              <thead className="text-left text-muted"><tr className="border-b [&>th]:pb-2 [&>th]:font-medium [&>th:nth-child(n+3)]:text-right"><th>{t('work')}</th><th>{t('state')}</th><th>{t('waiting')}</th><th>{t('active')}</th><th>{t('delayed')}</th></tr></thead>
              <tbody className="divide-y">{j.queues.map((q) => <tr key={q.name} className="[&>td]:py-3 [&>td:nth-child(n+3)]:text-right [&>td:nth-child(n+3)]:tabular-nums"><td className="font-medium">{area(q.name)}</td><td><span className="flex items-center gap-2">{dot(q.ok)}{q.ok ? t('running') : q.workers ? t('slow', { minutes: Math.round((q.oldestSec ?? 0) / 60) }) : t('nobody')}</span></td><td>{format.number(q.waiting)}</td><td>{format.number(q.active)}</td><td>{format.number(q.delayed)}</td></tr>)}</tbody>
            </table></div>
          </Card>
          {j.connections.length > 0 && <Card title={t('connections')}><ul className="divide-y text-sm">{j.connections.map((c, i) => <li key={i} className="py-3"><p className="font-medium">{c.name}, <span className="font-normal text-muted">{c.workspace}</span></p>{c.error && <p className="text-muted [overflow-wrap:anywhere]">{errors.has(c.error as 'INTERNAL') ? errors(c.error as 'INTERNAL') : c.error}</p>}</li>)}</ul></Card>}
          <Card title={t('failures')}>
            <p className="-mt-2 mb-4 max-w-prose text-sm text-muted">{t('failuresBody')}</p>
            {!j.failures.length && <p className="text-sm text-muted">{t('none')}</p>}
            <ul className="divide-y text-sm">{j.failures.map((f, i) => (
              <li key={i} className="grid grid-cols-1 gap-x-6 gap-y-0.5 py-3 md:grid-cols-[9rem_1fr_auto]"><span className="font-medium">{area(f.area)}</span><span className="min-w-0 [overflow-wrap:anywhere]">{f.code && errors.has(f.code as 'INTERNAL') ? errors(f.code as 'INTERNAL') : (f.code ?? f.detail ?? '')}<span className="block text-muted">{[f.workspace, f.code && f.detail].filter(Boolean).join(', ')}</span></span><time className="text-muted">{format.date(f.at)}</time></li>
            ))}</ul>
          </Card>
        </div>
      )}
    </>
  );
}
