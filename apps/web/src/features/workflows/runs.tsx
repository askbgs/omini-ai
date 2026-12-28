'use client';
import type { Page, WorkflowRunItem } from '@omniai/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button, Dialog, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useRun, useWorkflows } from './data';
import { ICONS } from './meta';
import { RunBadge, StepsView, useProblem } from './steps-view';

const FILTERS = ['all', 'WAITING', 'FAILED', 'COMPLETE'] as const;

export function Runs() {
  const t = useTranslations('wf'), common = useTranslations('common');
  const format = useFormat(), problem = useProblem(), router = useRouter(), params = useSearchParams();
  const { org, can } = useWorkspace();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const workflowId = params.get('workflow'), open = params.get('run');
  const { data: flows } = useWorkflows();
  const query = new URLSearchParams({ ...(workflowId && { workflowId }), ...(filter !== 'all' && { status: filter }) }).toString();
  const { data, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['org', org.id, `/workflow-runs?${query}`], enabled: can('workflows.use'), initialPageParam: '', refetchInterval: 10_000,
    queryFn: ({ pageParam }) => api<Page<WorkflowRunItem>>(`/workflow-runs?${query}${pageParam && `&cursor=${pageParam}`}`, { org: org.id }), getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const go = (run: string | null) => router.replace(`/workflows/runs?${new URLSearchParams({ ...(workflowId && { workflow: workflowId }), ...(run && { run }) })}`, { scroll: false });
  const rows = data?.pages.flatMap((p) => p.items) ?? [], flow = flows?.find((f) => f.id === workflowId);
  if (!can('workflows.use')) return <><PageTitle>{t('history')}</PageTitle><p className="text-muted">{t('viewerOnly')}</p></>;
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-3 mb-3"><Link href={flow ? `/workflows/${flow.id}` : '/workflows'}><ArrowLeft />{flow?.name ?? t('title')}</Link></Button>
      <PageTitle>{t('history')}</PageTitle>
      <div role="group" aria-label={t('show')} className="mb-5 flex flex-wrap gap-2">{FILTERS.map((f) => <Button key={f} size="sm" variant={filter === f ? 'primary' : 'secondary'} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === 'all' ? t('all') : t(`status.${f}`)}</Button>)}</div>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-60 rounded-3xl" />}
      {data && !rows.length && <p className="text-muted">{t('noRuns')}</p>}
      <ul className="space-y-2">
        {rows.map((r) => {
          const Icon = ICONS[r.trigger];
          return (
            <li key={r.id}><button type="button" onClick={() => go(r.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl bg-panel p-4 text-left hover:bg-raised">
              <Icon className="size-5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 basis-48"><span className="block font-medium [overflow-wrap:anywhere]">{r.workflowName}</span><span className={cn('line-clamp-1 text-sm', r.errorCode ? 'text-bad' : 'text-muted')}>{r.errorCode ? problem(r.errorCode, r.errorText) : [format.date(r.createdAt), r.version === null ? t('wasTest') : null, r.credits > 0 && t('credits', { n: format.number(r.credits) })].filter(Boolean).join(', ')}</span></span>
              <RunBadge status={r.status} waitingFor={r.waitingFor} />
            </button></li>
          );
        })}
      </ul>
      {hasNextPage && <Button variant="secondary" className="mt-5" busy={isFetchingNextPage} onClick={() => void fetchNextPage()}>{common('loadMore')}</Button>}
      <p className="mt-6 text-sm text-muted">{t('keptDays')}</p>
      <RunDialog id={open} onClose={() => go(null)} />
    </>
  );
}

function RunDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useTranslations('wf');
  const format = useFormat();
  const { data, error } = useRun(id);
  return (
    <Dialog open={!!id} onOpenChange={(o) => { if (!o) onClose(); }} title={data?.workflowName ?? t('run')} wide>
      {error && <ErrorNote error={error} />}
      {!data && !error && <Skeleton className="h-60" />}
      {data && <div className="space-y-4"><p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted"><RunBadge status={data.status} waitingFor={data.waitingFor} /><span>{format.date(data.createdAt)}</span>{data.credits > 0 && <span>{t('credits', { n: format.number(data.credits) })}</span>}</p><StepsView run={data} /></div>}
    </Dialog>
  );
}
