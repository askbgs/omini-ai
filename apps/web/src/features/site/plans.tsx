'use client';
import type { Currency, PublicPrices } from '@omniai/shared';
import { useTranslations } from 'next-intl';
import { useState, useSyncExternalStore } from 'react';
import { CurrencySwitch, PlanCard, price } from '@/features/billing/parts';
import { buttonStyles } from '@/components/ui/button-styles';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

const never = () => () => {};
/** Rupees for people in Sri Lanka, dollars for the rest of the world, as far as the prices are set. */
function useCurrency(p: PublicPrices) {
  const [picked, setPicked] = useState<Currency | null>(null);
  const here = useSyncExternalStore<Currency>(never, () => (Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Colombo' ? 'LKR' : 'USD'), () => 'LKR');
  const allowed = (['LKR', 'USD'] as const).filter((c) => [...p.plans.filter((x) => x.key !== 'FREE'), ...p.packs].some((x) => price(x, c)));
  const currency = picked ?? (allowed.includes(here) || !allowed.length ? here : allowed[0]!);
  return { currency, setPicked, allowed };
}

export function SitePlans({ prices: p, signedIn, short = false }: { prices: PublicPrices; signedIn: boolean; /** Only the plans, on the first page. */ short?: boolean }) {
  const t = useTranslations(), format = useFormat(), { currency, setPicked, allowed } = useCurrency(p);
  const go = (path: string) => (signedIn ? path : `/register?next=${encodeURIComponent(path)}`), packs = p.packs.filter((x) => price(x, currency)), sale = p.payable[currency];
  return (
    <>
      {allowed.length > 1 && <div className="mb-5"><CurrencySwitch value={currency} onChange={setPicked} allowed={[...allowed]} /></div>}
      {!sale && !short && <p className="mb-5 max-w-prose text-muted">{t('site.pricing.notYet')}</p>}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {p.plans.map((x) => (
          <PlanCard key={x.key} plan={x} currency={currency} noPrice={t('site.pay.soon')}>
            {x.key === 'FREE' ? <a href={signedIn ? '/' : '/register'} className={cn(buttonStyles(), 'w-full')}>{t(signedIn ? 'site.open' : 'site.start')}</a> : sale && !!price(x, currency) && <a href={go(`/billing/checkout?plan=${x.key}&currency=${currency}`)} className={cn(buttonStyles({ variant: 'secondary' }), 'w-full')}>{t('site.pricing.choose', { plan: t(`plans.${x.key}`) })}</a>}
          </PlanCard>
        ))}
      </ul>
      {!short && packs.length > 0 && (
        <section className="mt-16">
          <h2 className="text-3xl font-extrabold tracking-tight">{t('site.pricing.packs')}</h2>
          <p className="mt-2 max-w-prose text-muted">{t('site.pricing.packsBody')}</p>
          <ul className="mt-6 divide-y border-y">
            {packs.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-4">
                <span className="min-w-40 text-lg font-bold tabular-nums">{t('billing.creditsLine', { credits: format.number(x.credits) })}</span><span className="mr-auto text-lg tabular-nums">{format.money(price(x, currency)!, currency)}</span>
                {sale && <a href={go(`/billing/checkout?pack=${x.id}&currency=${currency}`)} className={buttonStyles({ variant: 'secondary' })}>{t('billing.buyCredits')}</a>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
