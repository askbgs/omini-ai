'use client';
import type { ErrorItem } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { Tag } from '@/features/billing/parts';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useStaff } from './staff';

export function ErrorsAdmin() {
  const t = useTranslations('adminErrors');
  const [state, setState] = useState<'open' | 'solved'>('open');
  const list = useQuery({ queryKey: ['admin', 'errors', state], queryFn: () => api<ErrorItem[]>(`/admin/errors?state=${state}`), refetchInterval: 30_000 });
  return (
    <>
      <PageTitle>{t('title')}</PageTitle>
      <p className="-mt-4 mb-6 max-w-prose text-muted">{t('body')}</p>
      <div role="group" aria-label={t('show')} className="mb-5 flex gap-1.5">{(['open', 'solved'] as const).map((s) => <button key={s} type="button" aria-pressed={state === s} onClick={() => setState(s)} className={cn('min-h-10 rounded-xl px-4 text-sm font-medium', state === s ? 'bg-fill text-on-fill' : 'bg-panel text-muted hover:text-ink')}>{t(s)}</button>)}</div>
      {list.error && <ErrorNote error={list.error} onRetry={() => void list.refetch()} />}
      {list.isPending && <Skeleton className="h-60 rounded-3xl" />}
      {list.data?.length === 0 && <p className="text-muted">{t(state === 'open' ? 'none' : 'noneSolved')}</p>}
      {!!list.data?.length && <ul className="divide-y rounded-3xl bg-panel px-5 py-2 sm:px-7">{list.data.map((e) => <Row key={e.id} e={e} />)}</ul>}
    </>
  );
}
function Row({ e }: { e: ErrorItem }) {
  const t = useTranslations('adminErrors');
  const format = useFormat();
  const may = useStaff();
  const toast = useToast();
  const client = useQueryClient();
  const solve = useMutation({ mutationFn: () => api(`/admin/errors/${e.id}/solve`, { method: 'POST' }), onSuccess: () => { toast(t('marked')); return client.invalidateQueries({ queryKey: ['admin'] }); } });
  return (
    <li className="py-4 text-sm">
      <details>
        <summary className="cursor-pointer"><span className="inline-block w-[calc(100%-1.5rem)] align-top"><span className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1"><strong className="min-w-0 flex-1 basis-60 text-base font-semibold [overflow-wrap:anywhere]">{e.message}</strong><Tag tone={e.service === 'browser' ? 'plain' : 'bad'}>{t(`service.${e.service}`)}</Tag></span><span className="mt-1 block text-muted">{t('times', { count: e.count })}, {t('last', { when: format.ago(e.lastSeen) })}</span></span></summary>
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-[auto_1fr]">{([['place', e.place], ['kind', e.name], ['first', format.date(e.firstSeen)], ['request', e.requestId]] as const).map(([k, v]) => v && <div key={k} className="contents"><dt className="text-muted">{t(k)}</dt><dd className="[overflow-wrap:anywhere]">{v}</dd></div>)}</dl>
        {e.stack && <pre className="mt-4 max-h-72 overflow-auto rounded-2xl bg-raised p-4 text-xs leading-relaxed" tabIndex={0}>{e.stack}</pre>}
        {solve.error && <div className="mt-3"><ErrorNote error={solve.error} /></div>}
        {!e.solvedAt && may('settings') && <Button size="sm" variant="secondary" className="mt-4" busy={solve.isPending} onClick={() => solve.mutate()}>{t('solve')}</Button>}
      </details>
    </li>
  );
}
