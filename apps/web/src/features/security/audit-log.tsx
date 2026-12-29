'use client';
import { AUDIT_AREAS, PLATFORM_AREAS, type AuditArea, type AuditItem, type MemberItem, type Page } from '@omniai/shared';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, controlStyles, ErrorNote, Skeleton } from '@/components/ui';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { download } from '@/lib/download';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

export function useAuditText() {
  const t = useTranslations('activity');
  const roles = useTranslations('roles');
  return (a: AuditItem) => {
    const role = a.action.startsWith('member.') && a.metadata.role;
    return t.has(a.action as 'org.created') ? t(a.action as 'org.created', { ...a.metadata, actor: a.actorName ?? '–', ...(role && { role: roles.has(role as 'OWNER') ? roles(role as 'OWNER') : role }) } as never) : a.action;
  };
}

/** The log of a workspace, or with `platform` the one of everything. */
export function AuditLog({ platform = false, canExport = true }: { platform?: boolean; canExport?: boolean }) {
  const t = useTranslations('audit');
  const format = useFormat();
  const text = useAuditText();
  const { org } = useWorkspace();
  const [f, setF] = useState({ area: '', person: '', from: '', to: '', q: '' });
  const [typed, setTyped] = useState('');
  const members = useOrgQuery<MemberItem[]>('/organizations/current/members', { enabled: !platform });
  const base = platform ? '/admin/audit' : '/audit', query = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const list = useInfiniteQuery({
    queryKey: platform ? ['admin', 'audit', query] : ['org', org.id, 'audit', query], initialPageParam: '', getNextPageParam: (l: Page<AuditItem>) => l.nextCursor,
    queryFn: ({ pageParam }) => api<Page<AuditItem>>(`${base}?${query}${pageParam && `&cursor=${pageParam}`}`, platform ? {} : { org: org.id }),
  });
  const file = useMutation({ mutationFn: () => download(`${base}/export?${query}`, `OmniAI-activity-${new Date().toISOString().slice(0, 10)}.csv`, platform ? undefined : org.id) });
  const rows = list.data?.pages.flatMap((p) => p.items), set = (change: Partial<typeof f>) => setF((x) => ({ ...x, ...change }));
  return (
    <>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        {platform ? (
          <form role="search" className="min-w-60 flex-1" onSubmit={(e) => { e.preventDefault(); set({ q: typed.trim() }); }}><input type="search" aria-label={t('search')} placeholder={t('search')} value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value) set({ q: '' }); }} className={controlStyles} /></form>
        ) : (
          <select aria-label={t('person')} value={f.person} onChange={(e) => set({ person: e.target.value })} className={cn(controlStyles, 'w-auto')}><option value="">{t('everyone')}</option>{members.data?.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select>
        )}
        <select aria-label={t('area')} value={f.area} onChange={(e) => set({ area: e.target.value })} className={cn(controlStyles, 'w-auto')}><option value="">{t('everything')}</option>{AUDIT_AREAS.filter((a) => platform || !PLATFORM_AREAS.includes(a)).map((a: AuditArea) => <option key={a} value={a}>{t(`areas.${a}`)}</option>)}</select>
        <label className="flex items-center gap-2 text-sm text-muted">{t('from')}<input type="date" value={f.from} max={f.to || undefined} onChange={(e) => set({ from: e.target.value })} className={cn(controlStyles, 'w-auto text-ink')} /></label>
        <label className="flex items-center gap-2 text-sm text-muted">{t('to')}<input type="date" value={f.to} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} className={cn(controlStyles, 'w-auto text-ink')} /></label>
        {canExport && <Button variant="secondary" busy={file.isPending} onClick={() => file.mutate()}><Download />{t('export')}</Button>}
      </div>
      {(list.error ?? file.error) && <div className="mb-4"><ErrorNote error={list.error ?? file.error} onRetry={list.error ? () => void list.refetch() : undefined} /></div>}
      {list.isPending && <Skeleton className="h-60 rounded-3xl" />}
      {rows?.length === 0 && <p className="text-muted">{t('none')}</p>}
      {!!rows?.length && (
        <ul className="divide-y rounded-3xl bg-panel px-5 py-2 sm:px-7">
          {rows.map((a) => (
            <li key={a.id} className="grid grid-cols-1 gap-x-6 gap-y-0.5 py-3.5 text-sm sm:grid-cols-[1fr_auto]">
              <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{text(a)}</span>
              <time dateTime={a.at} className="text-muted sm:text-right">{format.date(a.at)}</time>
              <span className="text-muted [overflow-wrap:anywhere] sm:col-span-2">{[a.actorName ?? t('nobody'), platform && a.workspace, a.ip].filter(Boolean).join(', ')}</span>
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && <Button variant="secondary" className="mt-4" busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{t('more')}</Button>}
    </>
  );
}
