'use client';
import type { Page, WaConversationItem } from '@omniai/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Bot } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useState } from 'react';
import { Button, controlStyles, ErrorNote, Skeleton } from '@/components/ui';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { shownPhone, useNumbers } from './data';
import { Connected, WaTabs } from './frame';
import { Thread } from './thread';

const VIEWS = ['open', 'needsPerson', 'mine', 'closed'] as const;

export function Inbox({ start }: { start: string | null }) {
  const t = useTranslations('wa');
  const { can } = useWorkspace();
  const [active, setActive] = useState(start);
  // The address changes without a page load, so the list keeps its place.
  const open = (id: string | null) => { setActive(id); history.replaceState(null, '', id ? `/whatsapp?c=${id}` : '/whatsapp'); };
  return (
    <div className="flex h-full flex-col">
      <h1 className="sr-only">WhatsApp</h1>
      <WaTabs className="shrink-0 px-2 sm:px-5" />
      {!can('whatsapp.use') ? <p className="p-6 text-muted">{t('viewerOnly')}</p> : (
        <Connected className="px-5 py-8 sm:px-8">
          <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[20rem_minmax(0,1fr)]">
            <div className={cn('min-h-0 md:border-r', active && 'hidden md:block')}><List active={active} onOpen={open} /></div>
            <div className={cn('min-h-0', !active && 'hidden md:block')}>{active ? <Thread key={active} id={active} onClose={() => open(null)} /> : <p className="grid h-full place-items-center p-8 text-center text-muted">{t('pickOne')}</p>}</div>
          </div>
        </Connected>
      )}
    </div>
  );
}

function List({ active, onOpen }: { active: string | null; onOpen: (id: string) => void }) {
  const t = useTranslations('wa');
  const format = useFormat();
  const { org } = useWorkspace();
  const { data: numbers } = useNumbers();
  const [view, setView] = useState<(typeof VIEWS)[number]>('open');
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query.trim());
  const params = new URLSearchParams({ view, limit: '30', ...(q && { q }) });
  const { data, error, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['org', org.id, 'wa-list', params.toString()], initialPageParam: '', placeholderData: (d) => d, refetchInterval: 5000, getNextPageParam: (last: Page<WaConversationItem>) => last.nextCursor ?? undefined,
    queryFn: ({ pageParam }) => api<Page<WaConversationItem>>(`/whatsapp/conversations?${params}${pageParam && `&cursor=${pageParam}`}`, { org: org.id }),
  });
  const items = data?.pages.flatMap((p) => p.items);
  return (
    <section aria-label={t('tabs.inbox')} className="flex h-full flex-col">
      <div className="space-y-2.5 p-3">
        <input type="search" className={controlStyles} aria-label={t('search')} placeholder={t('search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="flex flex-wrap gap-1">{VIEWS.map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn('min-h-8 rounded-lg px-2.5 text-sm font-medium', view === v ? 'bg-raised text-ink' : 'text-muted hover:text-ink')}>{t(`views.${v}`)}</button>)}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {error && !data && <ErrorNote error={error} onRetry={() => void refetch()} />}
        {!data && !error && <Skeleton className="m-1 h-40" />}
        {items?.length === 0 && <p className="px-3 py-6 text-sm text-muted">{t(q || view !== 'open' ? 'nothingHere' : 'inboxEmpty')}</p>}
        <ul className="space-y-0.5">
          {items?.map((c) => (
            <li key={c.id}>
              <button type="button" aria-current={c.id === active || undefined} onClick={() => onOpen(c.id)} className={cn('w-full rounded-2xl px-3 py-3 text-left hover:bg-panel', c.id === active && 'bg-raised hover:bg-raised')}>
                <span className="flex items-baseline justify-between gap-2"><span className={cn('min-w-0 truncate', c.unread ? 'font-bold' : 'font-medium')}>{c.contact.name}</span><span className="shrink-0 text-xs text-muted">{format.ago(c.lastMessageAt)}</span></span>
                <span className="mt-0.5 flex items-center gap-2 text-sm"><span className={cn('min-w-0 flex-1 truncate', c.unread ? 'text-ink' : 'text-muted')}>{c.preview || shownPhone(c.contact)}</span>
                  {c.handler === 'AI' && !c.needsPerson && <Bot aria-label={t('byAssistant')} className="size-4 shrink-0 text-muted" />}
                  {c.unread > 0 && <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-fill px-1.5 text-xs font-bold tabular-nums text-on-fill" aria-label={t('unread', { count: c.unread })}>{c.unread}</span>}
                </span>
                {(c.needsPerson || c.assignedTo || (numbers && numbers.length > 1)) && <span className="mt-1 block truncate text-xs">{c.needsPerson && <span className="font-semibold text-accent">{t('views.needsPerson')} </span>}<span className="text-muted">{[c.assignedTo?.name, numbers && numbers.length > 1 && c.numberName].filter(Boolean).join(', ')}</span></span>}
              </button>
            </li>
          ))}
        </ul>
        {hasNextPage && <Button variant="ghost" size="sm" className="mt-2" busy={isFetchingNextPage} onClick={() => void fetchNextPage()}>{t('loadMore')}</Button>}
      </div>
    </section>
  );
}
