'use client';
import { adjustSchema, giftSchema, PLAN_KEYS, type AdminWorkspace, type PlanKey } from '@omniai/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, controlStyles, Dialog, ErrorNote, Field, PageTitle, SelectField, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { Tag } from '@/features/billing/parts';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useStaff } from './staff';
import { WorkspaceDetail } from './workspace-detail';
import { toNumber, useDraft } from '@/lib/use-draft';

export function WorkspacesAdmin() {
  const t = useTranslations();
  const format = useFormat();
  const may = useStaff();
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<AdminWorkspace | null>(null);
  const { data, error, refetch } = useQuery({ queryKey: ['admin', 'workspaces', q], queryFn: () => api<AdminWorkspace[]>(`/admin/billing/workspaces?q=${encodeURIComponent(q)}`), placeholderData: (d) => d });
  return (
    <>
      <PageTitle>{t('adminWorkspaces.title')}</PageTitle>
      <p className="-mt-4 mb-6 text-muted">{t('adminWorkspaces.intro')}</p>
      <form role="search" className="mb-5 flex max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); setQ(typed.trim()); }}><input type="search" aria-label={t('adminWorkspaces.search')} placeholder={t('adminWorkspaces.search')} value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value) setQ(''); }} className={controlStyles} /><Button type="submit" variant="secondary">{t('adminWorkspaces.find')}</Button></form>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-60 rounded-3xl" />}
      {data?.length === 0 && <p className="text-muted">{t('adminWorkspaces.none')}</p>}
      {!!data?.length && (
        <ul className="divide-y rounded-3xl bg-panel px-3 py-2 sm:px-4">
          {data.map((w) => (
            <li key={w.id}><button type="button" onClick={() => setOpen(w)} className="grid w-full grid-cols-[1fr_auto] items-center gap-x-6 gap-y-1 rounded-2xl p-3 text-left text-sm hover:bg-raised md:grid-cols-[1.6fr_1.2fr_1fr_9rem]">
              <span className="min-w-0"><span className="block truncate font-semibold">{w.name}</span><span className="block truncate text-muted">{w.owner}</span></span>
              <span className="flex flex-wrap items-center gap-2 max-md:justify-end">{t(`plans.${w.plan}`)}{w.gateway === 'GIFT' && <Tag>{t('adminWorkspaces.given')}</Tag>}{w.suspended && <Tag tone="bad">{t('adminUsers.isSuspended')}</Tag>}{w.status !== 'ACTIVE' && <Tag tone={w.status === 'PAST_DUE' ? 'bad' : 'plain'}>{t(`adminWorkspaces.state.${w.status}`)}</Tag>}</span>
              <span className="text-muted">{t('dashboard.members')}: {format.number(w.members)}</span><span className="text-right tabular-nums">{t('billing.creditsLine', { credits: format.number(Math.floor(w.credits)) })}</span>
            </button></li>
          ))}
        </ul>
      )}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open?.name ?? ''}>{open && <div className="space-y-6"><p className="-mt-3 text-sm text-muted">{open.owner}</p><WorkspaceDetail id={open.id} paying={!!open.gateway && open.gateway !== 'GIFT' && open.status !== 'CANCELLED'} />{may('billing') && <Change w={open} done={() => setOpen(null)} />}</div>}</Dialog>
    </>
  );
}

function Change({ w, done }: { w: AdminWorkspace; done: () => void }) {
  const t = useTranslations();
  const toast = useToast();
  const client = useQueryClient();
  const after = async () => { toast(t('common.saved')); await client.invalidateQueries({ queryKey: ['admin'] }); done(); };
  const credits = useDraft({ start: { credits: '', reason: '' }, convert: (d) => ({ ...d, credits: toNumber(d.credits) }), schema: adjustSchema, submit: (body) => api(`/admin/billing/workspaces/${w.id}/credits`, { method: 'POST', body }), onSuccess: after });
  const plan = useDraft({ start: { plan: (w.plan === 'FREE' ? 'PRO' : w.plan) as PlanKey, until: '' }, convert: (d) => ({ plan: d.plan, until: d.until || null }), schema: giftSchema, submit: (body) => api(`/admin/billing/workspaces/${w.id}/plan`, { method: 'POST', body }), onSuccess: after });
  return (
    <div className="space-y-6 border-t pt-6">
      <form method="post" noValidate onSubmit={credits.submit} className="space-y-3">
        <h3 className="font-semibold">{t('adminWorkspaces.credits')}</h3>
        <div className="grid grid-cols-[8rem_1fr] gap-3"><Field label={t('billing.amount')} inputMode="numeric" placeholder="500" {...credits.field('credits')} /><Field label={t('adminPayments.reason')} maxLength={200} {...credits.field('reason')} /></div>
        <p className="text-sm text-muted">{t('adminWorkspaces.creditsHint')}</p>
        {credits.mutation.error && <ErrorNote error={credits.mutation.error} />}
        <Button type="submit" variant="secondary" busy={credits.mutation.isPending}>{t('adminWorkspaces.changeCredits')}</Button>
      </form>
      <form method="post" noValidate onSubmit={plan.submit} className="space-y-3 border-t pt-6">
        <h3 className="font-semibold">{t('adminWorkspaces.plan')}</h3>
        <div className="grid grid-cols-2 gap-3"><SelectField label={t('dashboard.plan')} value={plan.draft.plan} onChange={(e) => plan.set({ plan: e.target.value as PlanKey })}>{PLAN_KEYS.map((k) => <option key={k} value={k}>{t(`plans.${k}`)}</option>)}</SelectField><Field label={t('adminWorkspaces.until')} type="date" hint={t('adminWorkspaces.untilHint')} {...plan.field('until')} /></div>
        <p className="text-sm text-muted">{t(w.gateway && w.gateway !== 'GIFT' ? 'adminWorkspaces.planPaying' : 'adminWorkspaces.planHint')}</p>
        {plan.mutation.error && <ErrorNote error={plan.mutation.error} />}
        <Button type="submit" variant="secondary" busy={plan.mutation.isPending}>{t('adminWorkspaces.givePlan')}</Button>
      </form>
    </div>
  );
}
