'use client';
import { ticketMessageSchema, ticketSchema, type Page, type TicketDetail, type TicketItem, type TicketStatus } from '@omniai/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, MessageSquarePlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, ErrorNote, Field, PageTitle, Skeleton, TextArea } from '@/components/ui';
import { Tag } from '@/features/billing/parts';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';

const STATUS = ['OPEN', 'ANSWERED', 'CLOSED'] as const;

/** For customers their own questions, for staff everyone's. */
export function Tickets({ staff = false }: { staff?: boolean }) {
  const t = useTranslations('support');
  const format = useFormat();
  const router = useRouter();
  const open = useSearchParams().get('ticket');
  const [status, setStatus] = useState<TicketStatus>('OPEN');
  const [writing, setWriting] = useState(false);
  const base = staff ? '/admin/support' : '/support/tickets', here = staff ? '/admin/support' : '/help';
  const list = useInfiniteQuery({
    queryKey: ['tickets', staff, staff && status], initialPageParam: '', getNextPageParam: (l: Page<TicketItem>) => l.nextCursor, refetchInterval: 30_000,
    queryFn: ({ pageParam }) => (staff ? api<Page<TicketItem>>(`${base}?status=${status}${pageParam && `&cursor=${pageParam}`}`) : api<TicketItem[]>(base).then((items) => ({ items, nextCursor: null }))),
  });
  const go = (id: string | null) => { setWriting(false); router.replace((id ? `${here}?ticket=${id}` : here) as never, { scroll: false }); };
  const rows = list.data?.pages.flatMap((p) => p.items), side = open || writing || (!staff && rows?.length === 0);
  return (
    <>
      <PageTitle action={!staff && !!rows?.length && <Button onClick={() => { go(null); setWriting(true); }}><MessageSquarePlus />{t('ask')}</Button>}>{t(staff ? 'staffTitle' : 'title')}</PageTitle>
      <p className="-mt-4 mb-6 max-w-prose text-muted">{t(staff ? 'staffBody' : 'body')}</p>
      {list.error && <ErrorNote error={list.error} onRetry={() => void list.refetch()} />}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
        {(staff || !rows || rows.length > 0) && (
          <div className={cn('lg:col-span-2', side && 'max-lg:hidden')}>
            {staff && <div role="group" aria-label={t('show')} className="mb-3 flex flex-wrap gap-1.5">{STATUS.map((s) => <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className={cn('min-h-10 rounded-xl px-4 text-sm font-medium', status === s ? 'bg-fill text-on-fill' : 'bg-panel text-muted hover:text-ink')}>{t(`staffStatus.${s}`)}</button>)}</div>}
            {list.isPending && <Skeleton className="h-40 rounded-3xl" />}
            {rows?.length === 0 && <p className="text-muted">{t('none')}</p>}
            {!!rows?.length && <ul className="space-y-1 rounded-3xl bg-panel p-2">{rows.map((x) => (
              <li key={x.id}><button type="button" aria-current={open === x.id || undefined} onClick={() => go(x.id)} className={cn('w-full rounded-2xl p-3.5 text-left text-sm', open === x.id ? 'bg-raised' : 'hover:bg-raised')}>
                <span className="flex items-start justify-between gap-3"><span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{x.subject}</span>{!staff && <Tag tone={x.status === 'ANSWERED' ? 'good' : x.status === 'OPEN' ? 'warn' : 'plain'}>{t(`status.${x.status}`)}</Tag>}</span>
                <span className="mt-0.5 block text-muted [overflow-wrap:anywhere]">{x.from && `${x.from.name}, ${x.from.workspace}, `}{format.ago(x.at)}</span>
              </button></li>
            ))}</ul>}
            {list.hasNextPage && <Button variant="secondary" className="mt-3" busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{t('more')}</Button>}
          </div>
        )}
        <div className={cn('lg:col-span-3', !side && 'max-lg:hidden')}>
          {side && (open || !!rows?.length) && <Button variant="ghost" size="sm" className="-ml-2 mb-3 lg:hidden" onClick={() => go(null)}><ArrowLeft />{t('all')}</Button>}
          {open ? <Conversation key={open} id={open} staff={staff} base={base} /> : !staff && side ? <Ask done={go} /> : !!rows?.length && <p className="rounded-3xl bg-panel p-7 text-sm text-muted">{t('choose')}</p>}
        </div>
      </div>
    </>
  );
}

function Ask({ done }: { done: (id: string) => void }) {
  const t = useTranslations('support');
  const { org } = useWorkspace();
  const client = useQueryClient();
  const form = useApiForm<{ organizationId: string; subject: string; body: string }, { id: string }>({ schema: ticketSchema as never, defaultValues: { organizationId: org.id, subject: '', body: '' }, submit: (body) => api('/support/tickets', { method: 'POST', body }), onSuccess: ({ id }) => { void client.invalidateQueries({ queryKey: ['tickets'] }); done(id); } });
  return (
    <Card title={t('ask')}>
      <form method="post" noValidate onSubmit={form.onSubmit} className="space-y-4">
        <Field label={t('subject')} maxLength={150} {...form.field('subject')} />
        <TextArea label={t('question')} hint={t('questionHint')} rows={5} className="min-h-32" maxLength={5000} {...form.field('body')} />
        {form.mutation.error && <ErrorNote error={form.mutation.error} />}
        <Button type="submit" busy={form.mutation.isPending}>{t('send')}</Button>
      </form>
    </Card>
  );
}

function Conversation({ id, staff, base }: { id: string; staff: boolean; base: string }) {
  const t = useTranslations('support');
  const format = useFormat();
  const client = useQueryClient();
  const reload = () => Promise.all([client.invalidateQueries({ queryKey: ['tickets'] }), client.invalidateQueries({ queryKey: ['ticket', id] })]);
  const { data: x, error, refetch } = useQuery({ queryKey: ['ticket', id, staff], queryFn: () => api<TicketDetail>(`${base}/${id}`), refetchInterval: 15_000 });
  const form = useApiForm<{ body: string }>({ schema: ticketMessageSchema as never, defaultValues: { body: '' }, submit: (body) => api(`${base}/${id}/messages`, { method: 'POST', body }), onSuccess: () => { form.reset(); void reload(); } });
  const close = useMutation({ mutationFn: () => api(`${base}/${id}/close`, { method: 'POST' }), onSuccess: reload });
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  if (!x) return <Skeleton className="h-60 rounded-3xl" />;
  return (
    <Card title={x.subject} action={x.status !== 'CLOSED' && <Button size="sm" variant="secondary" busy={close.isPending} onClick={() => close.mutate()}>{t(staff ? 'close' : 'solved')}</Button>}>
      {x.from && <p className="-mt-3 mb-4 text-sm text-muted [overflow-wrap:anywhere]">{x.from.name}, {x.from.email}, {x.from.workspace}</p>}
      <ol className="space-y-3">
        {x.messages.map((m) => (
          <li key={m.id} className={cn('max-w-[88%] rounded-2xl p-4 text-sm', m.staff === staff ? 'ml-auto bg-fill/15' : 'bg-raised')}>
            <p className="mb-1 text-xs text-muted"><strong className="text-ink">{m.staff ? (m.author ? `${m.author}, OmniAI` : 'OmniAI') : staff ? m.author : t('you')}</strong>, {format.date(m.at)}</p>
            <p className="whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">{m.body}</p>
          </li>
        ))}
      </ol>
      {x.status === 'CLOSED' && <p className="mt-5 text-sm text-muted">{t('isClosed')}</p>}
      <form method="post" noValidate onSubmit={form.onSubmit} className="mt-5 space-y-3">
        <TextArea label={t('answer')} rows={3} maxLength={5000} {...form.field('body')} />
        {(form.mutation.error ?? close.error) && <ErrorNote error={form.mutation.error ?? close.error} />}
        <Button type="submit" busy={form.mutation.isPending}>{t('send')}</Button>
      </form>
    </Card>
  );
}
