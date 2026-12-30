import type { Locale } from '@omniai/shared';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { SiteFrame, WRAP } from '@/features/site/frame';
import { SitePlans } from '@/features/site/plans';
import { listed } from '@/features/site/preview';
import { getMe, publicPrices } from '@/lib/server';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const [t, locale] = await Promise.all([getTranslations('site.meta'), getLocale() as Promise<Locale>]);
  return listed('/pricing', locale, t('pricesTitle'), t('pricesText'));
}

export default async function Page() {
  const [t, prices, me] = await Promise.all([getTranslations('site'), publicPrices(), getMe().catch(() => null)]);
  const hero = <div className={cn(WRAP, 'pb-14 pt-10 sm:pb-20 sm:pt-14')}><h1 className="text-5xl font-extrabold tracking-tight sm:text-7xl">{t('pricing.title')}</h1><p className="mt-5 max-w-2xl text-lg sm:text-xl">{t('pricing.body')}</p></div>;
  return (
    <SiteFrame page="/pricing" signedIn={!!me} hero={hero}>
      <div className={cn(WRAP, 'py-12 sm:py-16')}>
        {prices ? <SitePlans prices={prices} signedIn={!!me} /> : <p role="alert">{t('pricing.trouble')}</p>}
        <section className="mt-16 max-w-prose"><h2 className="text-3xl font-extrabold tracking-tight">{t('pricing.how')}</h2><p className="mt-3 text-lg text-muted">{t('pay.body')}</p></section>
      </div>
    </SiteFrame>
  );
}
