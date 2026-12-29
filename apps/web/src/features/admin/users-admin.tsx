'use client';
import { PLATFORM_ROLES, suspendSchema, type AdminUser, type AdminUserDetail, type Page, type PlatformRole } from '@omniai/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button, ConfirmDialog, controlStyles, Dialog, ErrorNote, Field, PageTitle, SelectField, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { Tag } from '@/features/billing/parts';
import { useAuditText } from '@/features/security/audit-log';
import { useRoleName } from '@/features/security/roles';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useDraft } from '@/lib/use-draft';
import { cn } from '@/lib/utils';
import { useStaff } from './staff';

const FILTERS = ['all', 'staff', 'suspended', 'unconfirmed'] as const;

export function UsersAdmin() {
  const t = useTranslations('adminUsers');
  const format = useFormat();
  const router = useRouter();
  const open = useSearchParams().get('user');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const show = (id: string | null) => router.replace((id ? `/admin/users?user=${id}` : '/admin/users') as never, { scroll: false });
  const list = useInfiniteQuery({ queryKey: ['admin', 'users', filter, q], initialPageParam: '', getNextPageParam: (l: Page<AdminUser>) => l.nextCursor, queryFn: ({ pageParam }) => api<Page<AdminUser>>(`/admin/users?filter=${filter}&q=${encodeURIComponent(q)}${pageParam && `&cursor=${pageParam}`}`) });
  const rows = list.data?.pages.flatMap((p) => p.items);
  return (
    <>
      <PageTitle>{t('title')}</PageTitle>
      <div className="mb-5 flex flex-wrap gap-3">
        <div role="group" aria-label={t('show')} className="flex flex-wrap gap-1.5">{FILTERS.map((f) => <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={cn('min-h-10 rounded-xl px-4 text-sm font-medium', filter === f ? 'bg-fill text-on-fill' : 'bg-panel text-muted hover:text-ink')}>{t(`filter.${f}`)}</button>)}</div>
        <form role="search" className="min-w-60 flex-1 sm:max-w-sm" onSubmit={(e) => { e.preventDefault(); setQ(typed.trim()); }}><input type="search" aria-label={t('search')} placeholder={t('search')} value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value) setQ(''); }} className={controlStyles} /></form>
      </div>
      {list.error && <ErrorNote error={list.error} onRetry={() => void list.refetch()} />}
      {list.isPending && <Skeleton className="h-60 rounded-3xl" />}
      {rows?.length === 0 && <p className="text-muted">{t('none')}</p>}
      {!!rows?.length && (
        <ul className="divide-y rounded-3xl bg-panel px-3 py-2 sm:px-4">
          {rows.map((u) => (
            <li key={u.id}><button type="button" onClick={() => show(u.id)} className="grid w-full grid-cols-1 items-center gap-x-6 gap-y-1.5 rounded-2xl p-3 text-left text-sm hover:bg-raised md:grid-cols-[1.6fr_1.2fr_1fr]">
              <span className="min-w-0"><span className="block truncate font-semibold">{u.name}</span><span className="block truncate text-muted">{u.email}</span></span>
              <span className="flex flex-wrap gap-1.5"><Tags u={u} /></span>
              <span className="text-muted md:text-right">{u.lastSeenAt ? t('seen', { when: format.ago(u.lastSeenAt) }) : t('neverSeen')}</span>
            </button></li>
          ))}
        </ul>
      )}
      {list.hasNextPage && <Button variant="secondary" className="mt-4" busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{t('more')}</Button>}
      <Dialog open={!!open} onOpenChange={(o) => !o && show(null)} title={t('person')}>{open && <Person key={open} id={open} />}</Dialog>
    </>
  );
}
function Tags({ u }: { u: AdminUser }) {
  const t = useTranslations('adminUsers');
  return <>{u.suspended && <Tag tone="bad">{t('isSuspended')}</Tag>}{u.role !== 'USER' && <Tag tone="warn">{t(`role.${u.role}`)}</Tag>}{!u.confirmed && <Tag>{t('unconfirmed')}</Tag>}{u.twoStep && <Tag tone="good">{t('twoStep')}</Tag>}</>;
}

function Person({ id }: { id: string }) {
  const t = useTranslations('adminUsers');
  const common = useTranslations('common');
  const format = useFormat();
  const text = useAuditText();
  const role = useRoleName();
  const may = useStaff();
  const toast = useToast();
  const { me } = useWorkspace();
  const client = useQueryClient();
  const [asking, setAsking] = useState<'logout' | 'confirm' | 'two-step/reset' | null>(null);
  const [suspending, setSuspending] = useState(false);
  const [staffRole, setStaffRole] = useState<PlatformRole | null>(null);
  const { data: u, error, refetch } = useQuery({ queryKey: ['admin', 'user', id], queryFn: () => api<AdminUserDetail>(`/admin/users/${id}`) });
  const after = async () => { toast(common('saved')); setAsking(null); setSuspending(false); setStaffRole(null); await client.invalidateQueries({ queryKey: ['admin'] }); };
  const act = useMutation({ mutationFn: (what: string) => api(`/admin/users/${id}/${what}`, { method: 'POST' }), onSuccess: after, onError: () => setAsking(null) });
  const suspend = useDraft({ start: { reason: '' }, convert: (d) => d, schema: suspendSchema, submit: (body) => api(`/admin/users/${id}/suspend`, { method: 'POST', body }), onSuccess: after });
  const change = useMutation({ mutationFn: (r: PlatformRole) => api(`/admin/users/${id}/role`, { method: 'PUT', body: { role: r } }), onSuccess: after, onError: () => setStaffRole(null) });
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  if (!u) return <Skeleton className="h-72" />;
  const failed = act.error ?? change.error, self = u.id === me.user.id;
  return (
    <div className="space-y-6 text-sm">
      <div className="-mt-2"><p className="text-xl font-bold [overflow-wrap:anywhere]">{u.name}</p><p className="text-muted [overflow-wrap:anywhere]">{u.email}</p><div className="mt-2.5 flex flex-wrap gap-1.5"><Tags u={u} /></div></div>
      {u.suspendedReason && <p className="rounded-2xl bg-bad/10 p-3">{t('reasonWas', { reason: u.suspendedReason })}</p>}
      <dl className="grid grid-cols-2 gap-4"><div><dt className="text-muted">{t('since')}</dt><dd className="font-medium">{format.dayLong(u.createdAt)}</dd></div><div><dt className="text-muted">{t('devices')}</dt><dd className="font-medium">{format.number(u.sessions)}</dd></div></dl>
      {u.memberships.length > 0 && <section><h3 className="mb-2 font-semibold">{t('workspaces')}</h3><ul className="space-y-1.5">{u.memberships.map((m) => <li key={m.id} className="flex justify-between gap-4"><span className="min-w-0 [overflow-wrap:anywhere]">{m.name}</span><span className="shrink-0 text-muted">{role(m)}</span></li>)}</ul></section>}
      {u.activity.length > 0 && <section><h3 className="mb-2 font-semibold">{t('activity')}</h3><ul className="space-y-1.5">{u.activity.map((a) => <li key={a.id} className="flex justify-between gap-4"><span className="min-w-0 [overflow-wrap:anywhere]">{text(a)}</span><time className="shrink-0 text-muted">{format.ago(a.at)}</time></li>)}</ul></section>}
      {failed && <ErrorNote error={failed} />}
      {self && <p className="text-muted">{t('self')}</p>}
      {!self && may('users') && (
        <div className="space-y-4 border-t pt-5">
          {suspending ? (
            <form method="post" noValidate onSubmit={suspend.submit} className="space-y-3"><Field label={t('reason')} hint={t('reasonHint')} maxLength={300} {...suspend.field('reason')} />{suspend.mutation.error && <ErrorNote error={suspend.mutation.error} />}<div className="flex gap-2"><Button type="submit" variant="danger" busy={suspend.mutation.isPending}>{t('suspend')}</Button><Button variant="ghost" onClick={() => setSuspending(false)}>{common('cancel')}</Button></div></form>
          ) : (
            <div className="flex flex-wrap gap-2">
              {u.sessions > 0 && <Button size="sm" variant="secondary" onClick={() => setAsking('logout')}>{t('logout')}</Button>}{!u.confirmed && <Button size="sm" variant="secondary" onClick={() => setAsking('confirm')}>{t('confirm')}</Button>}{u.twoStep && <Button size="sm" variant="secondary" onClick={() => setAsking('two-step/reset')}>{t('resetTwoStep')}</Button>}
              {u.suspended ? <Button size="sm" busy={act.isPending} onClick={() => act.mutate('unsuspend')}>{t('unsuspend')}</Button> : <Button size="sm" variant="danger" onClick={() => setSuspending(true)}>{t('suspend')}</Button>}
            </div>
          )}
          {may('staff') && <SelectField label={t('platformRole')} hint={t(`roleBody.${staffRole ?? u.role}`)} value={staffRole ?? u.role} disabled={change.isPending || (!u.confirmed && u.role === 'USER')} onChange={(e) => setStaffRole(e.target.value as PlatformRole)}>{PLATFORM_ROLES.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}</SelectField>}
          {staffRole && staffRole !== u.role && <Button size="sm" busy={change.isPending} onClick={() => change.mutate(staffRole)}>{t('changeRole')}</Button>}
        </div>
      )}
      <ConfirmDialog open={!!asking} onOpenChange={(o) => !o && setAsking(null)} busy={act.isPending} onConfirm={() => asking && act.mutate(asking)} title={asking ? t(asking === 'logout' ? 'logout' : asking === 'confirm' ? 'confirm' : 'resetTwoStep') : ''} body={asking ? t(asking === 'logout' ? 'logoutBody' : asking === 'confirm' ? 'confirmBody' : 'resetBody') : ''} action={asking ? t(asking === 'logout' ? 'logout' : asking === 'confirm' ? 'confirm' : 'resetTwoStep') : ''} />
    </div>
  );
}
