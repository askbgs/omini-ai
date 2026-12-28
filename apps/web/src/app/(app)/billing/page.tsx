'use client';
import type { CreditBalance, CreditTransactionItem, Page, PlanItem, UsageByModel } from '@omniai/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button, Card, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

function Balance() {
  const t = useTranslations('billing');
  const format = useFormat();
  const { data, error, refetch } = useOrgQuery<CreditBalance>('/billing/credits');
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  return (
    <Card>
      <dl className="grid grid-cols-3 gap-4">
        {(['available', 'reserved', 'balance'] as const).map((k) => (
          <div key={k}>
            <dt className="text-sm text-muted">{t(k)}</dt>
            <dd className="mt-1 text-xl font-bold tabular-nums sm:text-3xl">{data ? format.number(data[k]) : <Skeleton className="h-9" />}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function History() {
  const t = useTranslations();
  const format = useFormat();
  const { org } = useWorkspace();
  const q = useInfiniteQuery({
    queryKey: ['org', org.id, 'transactions'],
    initialPageParam: '',
    queryFn: ({ pageParam }) => api<Page<CreditTransactionItem>>(`/billing/transactions?limit=20${pageParam && `&cursor=${pageParam}`}`, { org: org.id }),
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = q.data?.pages.flatMap((p) => p.items);
  return (
    <Card title={t('billing.history')}>
      {q.error && <ErrorNote error={q.error} onRetry={() => void q.refetch()} />}
      {q.isPending && <Skeleton className="h-24" />}
      {rows?.length === 0 && <p className="text-sm text-muted">{t('billing.empty')}</p>}
      {!!rows?.length && (
        <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
          <table className="w-full min-w-[30rem] text-sm">
            <thead className="text-left text-muted">
              <tr className="border-b [&>th]:pb-2 [&>th]:font-medium"><th>{t('billing.date')}</th><th>{t('billing.type')}</th><th className="text-right">{t('billing.amount')}</th><th className="text-right">{t('billing.after')}</th></tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.id} className="[&>td]:py-3">
                  <td className="text-muted">{format.date(r.createdAt)}</td>
                  <td>{t(`billing.types.${r.type}` as 'billing.types.USAGE_REFUND')}</td>
                  <td className={cn('text-right font-medium tabular-nums', r.amount > 0 && 'text-good')}>{format.signed(r.amount)}</td>
                  <td className="text-right tabular-nums">{format.number(r.balanceAfter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage && <Button variant="secondary" className="mt-4" busy={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t('common.loadMore')}</Button>}
    </Card>
  );
}

function Usage() {
  const t = useTranslations('billing');
  const format = useFormat();
  const { data, error, refetch } = useOrgQuery<UsageByModel[]>('/billing/usage?days=30');
  return (
    <Card title={t('usage')}>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-16" />}
      {data?.length === 0 && <p className="text-sm text-muted">{t('noUsage')}</p>}
      {!!data?.length && (
        <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
          <table className="w-full min-w-[30rem] text-sm">
            <thead className="text-left text-muted"><tr className="border-b [&>th]:pb-2 [&>th]:font-medium"><th>{t('model')}</th><th className="text-right">{t('replies')}</th><th className="text-right">{t('tokens')}</th><th className="text-right">{t('amount')}</th></tr></thead>
            <tbody className="divide-y">
              {data.map((r) => (
                <tr key={r.model} className="tabular-nums [&>td]:py-3 [&>td+td]:text-right"><td>{r.model}</td><td>{format.number(r.requests)}</td><td className="text-muted">{format.number(r.inputTokens)} / {format.number(r.outputTokens)}</td><td className="font-medium">{format.number(r.credits)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function Plans() {
  const t = useTranslations();
  const format = useFormat();
  const plans = useOrgQuery<PlanItem[]>('/billing/plans');
  const subscription = useOrgQuery<{ plan: string } | null>('/billing/subscription');
  if (plans.error) return <ErrorNote error={plans.error} onRetry={() => void plans.refetch()} />;
  return (
    <Card title={t('billing.plans')}>
      <p className="-mt-2 mb-4 text-sm text-muted">{t('billing.notSold')}</p>
      {!plans.data && <Skeleton className="h-40" />}
      <ul className="divide-y">
        {plans.data?.map((p) => (
          <li key={p.key} className="flex flex-wrap items-baseline gap-x-6 gap-y-1 py-3.5 text-sm">
            <span className="flex w-40 items-baseline gap-2 text-base font-semibold">{t(`plans.${p.key}` as 'plans.FREE')}
              {subscription.data?.plan === p.key && <span className="text-xs font-medium text-accent">{t('billing.current')}</span>}
            </span>
            <span className="min-w-52 flex-1">{t('billing.monthly', { credits: format.number(p.monthlyCredits) })}</span>
            <span className="min-w-40 text-muted">{t('billing.seats', { count: p.maxMembers })}</span>
            <span className="min-w-28 text-right tabular-nums">{p.priceLkrCents === null ? <span className="text-muted">{t('billing.noPrice')}</span> : format.money(p.priceLkrCents, 'LKR')}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function BillingPage() {
  const t = useTranslations();
  const { can } = useWorkspace();
  return (
    <>
      <PageTitle>{t('nav.billing')}</PageTitle>
      {can('billing.read') ? <div className="space-y-4"><Balance /><Usage /><History /><Plans /></div> : <p className="text-muted">{t('billing.noAccess')}</p>}
    </>
  );
}
