'use client';
import type { Currency, PackItem, PaymentWays, PlanItem, PlanKey, SubscriptionItem } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Minus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { LegalLinks } from '@/components/legal-links';
import { Button, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CurrencySwitch, Tag } from './parts';

const price = (x: PlanItem | PackItem, c: Currency) => (c === 'LKR' ? x.priceLkrCents : x.priceUsdCents);

export function Plans() {
  const t = useTranslations();
  const format = useFormat();
  const toast = useToast();
  const router = useRouter();
  const client = useQueryClient();
  const { org, can } = useWorkspace();
  const [picked, setPicked] = useState<Currency | null>(null);
  const plans = useOrgQuery<PlanItem[]>('/billing/plans'), packs = useOrgQuery<PackItem[]>('/billing/packs'), ways = useOrgQuery<PaymentWays>('/billing/ways'), sub = useOrgQuery<SubscriptionItem>('/billing/subscription');
  const trial = useMutation({
    mutationFn: (plan: PlanKey) => api('/billing/trial', { method: 'POST', org: org.id, body: { plan } }),
    onSuccess: async (_, plan) => { toast(t('billing.trialStarted', { plan: t(`plans.${plan}`) })); await client.invalidateQueries({ queryKey: ['org', org.id] }); router.push('/billing'); },
  });
  const failed = [plans, packs, ways, sub].find((q) => q.error);
  const s = sub.data, w = ways.data;
  const back = <Link href="/billing" className="mb-5 inline-flex min-h-8 items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="size-4" />{t('nav.billing')}</Link>;
  if (!can('billing.manage')) return <>{back}<p className="text-muted">{t('billing.ownersOnly')}</p></>;
  if (failed) return <>{back}<ErrorNote error={failed.error} onRetry={() => void failed.refetch()} /></>;
  if (!plans.data || !packs.data || !w || !s) return <>{back}<Skeleton className="h-96 rounded-3xl" /></>;
  // Only currencies in which something can really be paid.
  const allowed = (['LKR', 'USD'] as const).filter((c) => w[c].length && [...plans.data.filter((p) => p.key !== 'FREE'), ...packs.data].some((x) => price(x, c)));
  const currency = picked && allowed.includes(picked) ? picked : (allowed[0] ?? 'LKR'), offers = packs.data.filter((p) => price(p, currency));
  return (
    <>
      {back}
      <PageTitle action={<CurrencySwitch value={currency} onChange={setPicked} allowed={allowed} />}>{t('billing.plansTitle')}</PageTitle>
      {!allowed.length && <p className="-mt-3 mb-6 text-muted">{t('billing.nothingForSale')}</p>}
      {w.test && !!allowed.length && <p className="-mt-3 mb-6 text-sm text-muted">{t('billing.testMode')}</p>}
      {trial.error && <div className="mb-4"><ErrorNote error={trial.error} /></div>}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {plans.data.map((p) => {
          const cost = price(p, currency), current = p.key === s.plan, running = current && (s.status === 'ACTIVE' || s.status === 'PAST_DUE') && s.gateway !== 'GIFT';
          const lines: [string, boolean][] = [
            [t('billing.monthly', { credits: format.number(p.monthlyCredits) }), true], [t('billing.seats', { count: p.maxMembers }), true],
            [p.maxAgents === null ? t('billing.has.agentsAll') : t('billing.has.agents', { count: p.maxAgents }), p.maxAgents !== 0], [p.maxWorkflows === null ? t('billing.has.workflowsAll') : t('billing.has.workflows', { count: p.maxWorkflows }), p.maxWorkflows !== 0],
            [p.maxWhatsapp === null ? t('billing.has.whatsappAll') : t('billing.has.whatsapp', { count: p.maxWhatsapp }), p.maxWhatsapp !== 0], [t('billing.has.video'), p.video], [t('billing.has.roles'), p.customRoles],
          ];
          return (
            <li key={p.key} className={cn('flex flex-col rounded-3xl bg-panel p-6', current && 'outline-2 -outline-offset-2 outline-fill')}>
              <div className="flex min-h-7 items-center justify-between gap-2"><h2 className="text-lg font-bold">{t(`plans.${p.key}`)}</h2>{current && <Tag>{t('billing.current')}</Tag>}</div>
              <p className="mt-3 min-h-14">{p.key === 'FREE' ? <span className="text-3xl font-extrabold tracking-tight">{format.money(0, currency)}</span> : cost ? <><span className="text-3xl font-extrabold tracking-tight tabular-nums">{format.money(cost, currency)}</span><span className="block text-sm text-muted">{t('billing.aMonth')}</span></> : <span className="text-muted">{t('billing.noPrice')}</span>}</p>
              <ul className="mb-6 mt-5 space-y-2.5 text-sm">{lines.map(([text, yes]) => <li key={text} className={cn('flex gap-2.5', !yes && 'text-muted')}>{yes ? <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" /> : <Minus aria-hidden className="mt-0.5 size-4 shrink-0" />}<span>{yes ? text : t('billing.has.not', { what: text })}</span></li>)}</ul>
              <div className="mt-auto space-y-2">
                {p.key !== 'FREE' && !running && !!cost && <Button asChild className="w-full"><Link href={`/billing/checkout?plan=${p.key}&currency=${currency}`}>{t(current && s.status === 'TRIAL' ? 'billing.keep' : 'billing.take', { plan: t(`plans.${p.key}`) })}</Link></Button>}
                {s.canTry && p.trialDays > 0 && <Button variant="secondary" className="w-full" busy={trial.isPending && trial.variables === p.key} onClick={() => trial.mutate(p.key)}>{t('billing.try', { days: p.trialDays })}</Button>}
              </div>
            </li>
          );
        })}
      </ul>
      {s.gateway && s.gateway !== 'GIFT' && s.status !== 'CANCELLED' && <p className="mt-4 text-sm text-muted">{t('billing.switchHint')}</p>}
      <section id="credits" className="mt-12 scroll-mt-6">
        <h2 className="text-2xl font-extrabold tracking-tight">{t('billing.moreCredits')}</h2>
        <p className="mt-1 max-w-xl text-muted">{t('billing.moreCreditsBody')}</p>
        {offers.length ? (
          <ul className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {offers.map((p) => <li key={p.id}><Link href={`/billing/checkout?pack=${p.id}&currency=${currency}`} className="flex items-center justify-between gap-4 rounded-3xl bg-panel p-6 hover:bg-raised"><span className="text-lg font-bold tabular-nums">{t('billing.creditsLine', { credits: format.number(p.credits) })}</span><span className="font-semibold tabular-nums text-accent">{format.money(price(p, currency)!, currency)}</span></Link></li>)}
          </ul>
        ) : <p className="mt-4 text-sm text-muted">{t('billing.noPacks')}</p>}
      </section>
      <LegalLinks className="mt-12 border-t pt-6" />
    </>
  );
}
