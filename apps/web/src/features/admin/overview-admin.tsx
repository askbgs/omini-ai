'use client';
import type { AdminOverview } from '@omniai/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, CircleCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Card, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { Bars } from '@/features/billing/bars';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useStaff } from './staff';

const SETUP = { ai: '/admin/ai', prices: '/admin/billing', payments: '/admin/gateways', email: '/admin/email', storage: null, twoStep: '/settings/security' } as const;

export function OverviewAdmin() {
  const t = useTranslations('adminHome');
  const format = useFormat();
  const may = useStaff();
  const { data: d, error, refetch } = useQuery({ queryKey: ['admin', 'overview'], queryFn: () => api<AdminOverview>('/admin/overview'), refetchInterval: 60_000 });
  if (error) return <><PageTitle>{t('title')}</PageTitle><ErrorNote error={error} onRetry={() => void refetch()} /></>;
  if (!d) return <><PageTitle>{t('title')}</PageTitle><Skeleton className="h-96 rounded-3xl" /></>;
  const todo = ([['incidents', '/admin/health', 'view'], ['errors', '/admin/errors', 'view'], ['tickets', '/admin/support', 'support'], ['transfers', '/admin/payments?filter=waiting', 'billing'], ['payments', '/admin/payments?filter=problems', 'billing'], ['quietQueues', '/admin/jobs', 'view'], ['failed24', '/admin/jobs', 'view']] as const).filter(([k, , need]) => d.todo[k] > 0 && may(need));
  const missing = (Object.keys(SETUP) as (keyof typeof SETUP)[]).filter((k) => !d.setup[k]);
  const figure = (label: string, value: number, more: string) => <div><dt className="text-sm text-muted">{label}</dt><dd className="text-4xl font-extrabold tracking-tight tabular-nums">{format.number(value)}</dd><dd className="mt-1 text-sm text-muted">{more}</dd></div>;
  return (
    <>
      <PageTitle>{t('title')}</PageTitle>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
        <Card title={t('todo')} className="lg:col-span-2">
          {!todo.length && <p className="flex items-center gap-2 text-sm text-muted"><CircleCheck className="size-5 text-good" />{t('nothing')}</p>}
          <ul className="-mx-3">{todo.map(([k, href]) => <li key={k}><Link href={href as never} className="flex items-center gap-4 rounded-2xl p-3 text-sm hover:bg-raised"><strong className="min-w-9 text-2xl font-extrabold tabular-nums text-accent">{format.number(d.todo[k])}</strong><span className="flex-1">{t(`todos.${k}`)}</span><ChevronRight aria-hidden className="size-4 text-muted" /></Link></li>)}</ul>
        </Card>
        <Card className="lg:col-span-3">
          <dl className="grid grid-cols-1 gap-6 sm:grid-cols-2">
            {figure(t('users'), d.users.total, t('usersMore', { active: format.number(d.users.active7), fresh: format.number(d.users.new30) }))}
            {figure(t('workspaces'), d.workspaces.total, t('workspacesMore', { paying: format.number(d.workspaces.paying) }))}
          </dl>
          {(d.users.suspended > 0 || d.workspaces.suspended > 0) && <p className="mt-5 text-sm text-muted">{t('suspended', { users: d.users.suspended, workspaces: d.workspaces.suspended })}</p>}
        </Card>
        {missing.length > 0 && may('settings') && (
          <Card title={t('setup')} className="lg:col-span-5">
            <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">{missing.map((k) => { const href = SETUP[k], inner = <><span className="min-w-0 flex-1"><span className="block font-semibold">{t(`setups.${k}`)}</span><span className="text-muted">{t(`setupsBody.${k}`)}</span></span>{href && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />}</>; return <li key={k} className="-mx-3 text-sm">{href ? <Link href={href} className="flex items-center gap-4 rounded-2xl p-3 hover:bg-raised">{inner}</Link> : <div className="flex p-3">{inner}</div>}</li>; })}</ul>
          </Card>
        )}
        <Card title={t('signups')} className="lg:col-span-5"><Bars label={t('newUsers')} points={d.signups.map((s) => ({ key: s.date, value: s.users, name: format.dayShort(`${s.date}T06:00:00Z`) }))} show={(n) => format.number(n)} whole /></Card>
      </div>
    </>
  );
}
