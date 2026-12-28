'use client';
import type { ConversationItem, DashboardResponse, Page } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { ArrowRight, Circle, CircleCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button, Card, ErrorNote, PageTitle, Skeleton, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';

function Step({ done, children, action }: { done: boolean; children: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
      {done ? <CircleCheck className="size-5 shrink-0 text-good" /> : <Circle className="size-5 shrink-0 text-muted" />}
      <span className={done ? 'min-w-0 flex-1 text-muted' : 'min-w-0 flex-1 basis-40'}>{children}</span>
      {!done && action}
    </li>
  );
}

function Setup({ data }: { data: DashboardResponse }) {
  const t = useTranslations('dashboard');
  const { me, org, can } = useWorkspace();
  const toast = useToast();
  const errorText = useErrorText();
  const resend = useMutation({
    mutationFn: () => api('/auth/resend-verification', { method: 'POST' }),
    onSuccess: () => toast(t('resent', { email: me.user.email })),
    onError: (e) => toast(errorText(e), true),
  });
  const verified = me.user.emailVerified || !me.emailEnabled;
  const named = org.name !== me.user.name;
  const invited = data.members.count > 1 || data.openInvitations > 0;
  const done = verified && (!can('org.update') || named) && (!can('members.invite') || invited);
  if (done) return null;
  return (
    <Card title={t('setup')} className="md:col-span-2">
        <ul className="-my-2.5 divide-y">
          <Step done={verified} action={<Button size="sm" variant="secondary" busy={resend.isPending} onClick={() => resend.mutate()}>{t('resend')}</Button>}>{t('stepVerify')}</Step>
          {can('org.update') && <Step done={named} action={<GoTo href="/settings/workspace" label={t('stepName')} />}>{t('stepName')}</Step>}
          {can('members.invite') && <Step done={invited} action={<GoTo href="/settings/members" label={t('stepInvite')} />}>{t('stepInvite')}</Step>}
        </ul>
    </Card>
  );
}

function RecentChats() {
  const t = useTranslations('chat');
  const format = useFormat();
  const { data } = useOrgQuery<Page<ConversationItem>>('/chat/conversations?limit=5');
  return (
    <Card title={t('recent')} className="md:col-span-2" action={<Button asChild size="sm" variant="secondary"><Link href="/chat">{t('new')}</Link></Button>}>
      {!data && <Skeleton className="h-20" />}
      {data?.items.length === 0 && <p className="text-sm text-muted">{t('noneYet')}</p>}
      <ul className="-my-1 text-sm">
        {data?.items.map((c) => (
          <li key={c.id}><Link href={`/chat/${c.id}` as never} className="-mx-3 flex min-h-10 items-center justify-between gap-4 rounded-lg px-3 hover:bg-raised"><span className="truncate">{c.title}</span><span className="shrink-0 text-xs text-muted">{format.ago(c.lastMessageAt)}</span></Link></li>
        ))}
      </ul>
    </Card>
  );
}

const GoTo = ({ href, label }: { href: string; label: string }) => (
  <Button asChild size="sm" variant="secondary"><Link href={href as never} aria-label={label}><ArrowRight /></Link></Button>
);

export default function Dashboard() {
  const t = useTranslations();
  const format = useFormat();
  const { me, can } = useWorkspace();
  const { data, error, refetch } = useOrgQuery<DashboardResponse>('/dashboard');
  const title = <PageTitle>{t('dashboard.greeting', { name: me.user.name })}</PageTitle>;
  if (error) return <>{title}<ErrorNote error={error} onRetry={() => void refetch()} /></>;
  if (!data) return <>{title}<div className="grid gap-4 md:grid-cols-4"><Skeleton className="h-40 md:col-span-2" /><Skeleton className="h-40" /><Skeleton className="h-40" /><Skeleton className="h-60 md:col-span-4" /></div></>;

  const { credits, plan, members, activity } = data;
  return (
    <>
      {title}
      <div className="grid gap-4 md:grid-cols-4">
        {credits && (
          <Card className="md:col-span-2">
            <p className="text-sm text-muted">{t('dashboard.credits')}</p>
            <p className="mt-1 text-5xl font-bold tracking-tight tabular-nums">{format.number(credits.available)}</p>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-sm">
              <span className="text-muted">{credits.reserved ? t('dashboard.reserved', { amount: format.number(credits.reserved) }) : t('dashboard.noneReserved')}</span>
              <Link href="/billing" className="font-medium text-blue underline-offset-4 hover:underline">{t('dashboard.seeUsage')}</Link>
            </div>
          </Card>
        )}
        <Card>
          <p className="text-sm text-muted">{t('dashboard.plan')}</p>
          <p className="mt-1 text-2xl font-bold">{plan ? t(`plans.${plan.key}` as 'plans.FREE') : '–'}</p>
        </Card>
        <Card>
          <p className="text-sm text-muted">{t('dashboard.members')}</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{members.count}</p>
          <p className="mt-1 text-sm text-muted">{t('dashboard.seats', { count: members.count, limit: members.limit })}</p>
          {data.openInvitations > 0 && <p className="text-sm text-muted">{t('dashboard.invitations', { count: data.openInvitations })}</p>}
        </Card>
        {can('chat.use') && <RecentChats />}
        <Setup data={data} />
        {activity && (
          <Card title={t('dashboard.activity')} className="md:col-span-2">
            <ul className="space-y-3 text-sm">
              {activity.map((a) => (
                <li key={a.id} className="flex items-baseline justify-between gap-4">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{t(`activity.${a.action}` as never, { actor: a.actorName ?? '', ...a.metadata } as never)}</span>
                  <time dateTime={a.createdAt} className="shrink-0 text-xs text-muted">{format.ago(a.createdAt)}</time>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
