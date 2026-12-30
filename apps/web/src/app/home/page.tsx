import type { Locale } from '@omniai/shared';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import Image from 'next/image';
import agents from '@/assets/modules/agents.webp';
import assistant from '@/assets/modules/assistant.webp';
import chat from '@/assets/modules/chat.webp';
import images from '@/assets/modules/images.webp';
import knowledge from '@/assets/modules/knowledge.webp';
import videos from '@/assets/modules/videos.webp';
import whatsapp from '@/assets/modules/whatsapp.webp';
import workflows from '@/assets/modules/workflows.webp';
import { buttonStyles } from '@/components/ui/button-styles';
import { DARK, SiteFrame, WRAP } from '@/features/site/frame';
import { Jobs } from '@/features/site/jobs';
import { SitePlans } from '@/features/site/plans';
import { listed } from '@/features/site/preview';
import { SCREENS } from '@/features/site/screens';
import { getMe, platform, publicPrices } from '@/lib/server';
import { sitePath, siteUrl } from '@/lib/site';
import { cn } from '@/lib/utils';

const TOOLS = { chat, agents, whatsapp, workflows, images, videos, assistant, knowledge }, USES = ['shop', 'class', 'travel', 'office'] as const, QUESTIONS = ['card', 'models', 'data', 'whatsapp', 'end'] as const;
/** The same request, once in each language. */
const SAME: [Locale, string][] = [['ta', 'இந்த வாடிக்கையாளருக்கு அன்பாகப் பதில் எழுது.'], ['si', 'මෙම පාරිභෝගිකයාට කාරුණිකව පිළිතුරක් ලියන්න.'], ['en', 'Write this customer a friendly reply.']];
const H2 = 'text-3xl font-extrabold tracking-tight sm:text-5xl';

export async function generateMetadata(): Promise<Metadata> {
  const [t, locale] = await Promise.all([getTranslations('site.meta'), getLocale() as Promise<Locale>]);
  return listed('/home', locale, t('homeTitle'), t('homeText'));
}

export default async function Page() {
  const [t, nav, locale, prices, me, open] = await Promise.all([getTranslations('site'), getTranslations('nav'), getLocale() as Promise<Locale>, publicPrices(), getMe().catch(() => null), platform()]);
  const free = prices?.plans.find((p) => p.key === 'FREE')?.monthlyCredits, start = me ? { href: '/', text: t('open') } : open?.registration === false ? { href: '/login', text: t('login') } : { href: '/register', text: t('start') };
  // Only facts that stand on this page as well.
  const facts = JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebSite', name: 'OmniAI', url: siteUrl().href, description: t('meta.homeText'), inLanguage: ['en', 'ta', 'si'] }).replace(/</g, '\\u003c');
  const hero = (
    <div className={cn(WRAP, 'pt-10 sm:pt-14')}>
      <div className="grid items-end gap-x-14 gap-y-6 lg:grid-cols-[1.4fr_1fr]">
        <h1 className={cn('font-extrabold tracking-tight', locale === 'en' ? 'text-[clamp(3.25rem,7vw,6.5rem)] leading-[0.95]' : 'text-[clamp(2.5rem,6vw,5.5rem)] leading-[1.2]')}>{t('hero.title')}</h1>
        <div className="lg:pb-2">
          <p className="max-w-xl text-lg sm:text-xl">{t('hero.body')}</p>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3"><a href={start.href} className={cn(buttonStyles(), DARK, 'min-h-12 px-6 text-base')}>{start.text}</a><p className="max-w-60 text-sm font-medium">{free ? t('hero.free', { credits: new Intl.NumberFormat('en-LK').format(free) }) : t('hero.noCard')}</p></div>
        </div>
      </div>
      <div id="features" className="scroll-mt-4 pb-10 pt-14 sm:pt-20"><Jobs screens={SCREENS[locale]} /></div>
    </div>
  );
  return (
    <SiteFrame page="/home" signedIn={!!me} hero={hero}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: facts }} />
      <section className={cn(WRAP, 'pt-20 sm:pt-28 lg:pt-48')}>
        <h2 className={H2}>{t('all.title')}</h2>
        <p className="mt-4 max-w-prose text-lg text-muted">{t('all.body')}</p>
        <ul className="mt-12 grid gap-x-8 gap-y-8 sm:grid-cols-2 sm:gap-y-12 lg:grid-cols-4">
          {(Object.keys(TOOLS) as (keyof typeof TOOLS)[]).map((k) => <li key={k} className="flex items-center gap-5 sm:block"><Image src={TOOLS[k]} alt="" unoptimized className="size-16 shrink-0 sm:size-24" /><div className="min-w-0 sm:mt-4"><h3 className="text-lg font-bold">{nav(k)}</h3><p className="mt-1 text-muted">{t(`all.${k}`)}</p></div></li>)}
        </ul>
      </section>
      <section className={cn(WRAP, 'pt-24 sm:pt-32')}>
        <h2 className={H2}>{t('uses.title')}</h2>
        <ul className="mt-10 divide-y border-y">
          {USES.map((u) => <li key={u} className="grid gap-x-10 gap-y-2 py-7 lg:grid-cols-[14rem_1fr_1fr]"><h3 className="text-2xl font-extrabold tracking-tight">{t(`uses.${u}.who`)}</h3><p className="max-w-prose text-lg text-muted">{t(`uses.${u}.when`)}</p><p className="max-w-prose text-lg">{t(`uses.${u}.then`)}</p></li>)}
        </ul>
      </section>
      <section className="mt-24 bg-fill text-on-fill sm:mt-32">
        <div className={cn(WRAP, 'grid gap-x-16 gap-y-10 py-16 sm:py-24 lg:grid-cols-[1fr_1.6fr]')}>
          <div><h2 className={H2}>{t('languages.title')}</h2><p className="mt-5 max-w-prose text-lg">{t('languages.body')}</p></div>
          <ul className="space-y-6 text-2xl font-bold leading-snug sm:text-4xl sm:leading-snug">{SAME.map(([l, text]) => <li key={l} lang={l}>{text}</li>)}</ul>
        </div>
      </section>
      <section className={cn(WRAP, 'pt-20 sm:pt-28')}>
        <h2 className={H2}>{t('pay.title')}</h2>
        <p className="mb-8 mt-4 max-w-prose text-lg text-muted">{t('pay.body')}</p>
        {prices && <SitePlans prices={prices} signedIn={!!me} short />}
        <p className="mt-6"><a href={sitePath('/pricing', locale)} className="font-semibold text-accent underline underline-offset-4">{t('pay.all')}</a></p>
      </section>
      <section className={cn(WRAP, 'grid gap-x-16 gap-y-8 pt-24 sm:pt-32 lg:grid-cols-[1fr_1.6fr]')}>
        <h2 className={H2}>{t('faq.title')}</h2>
        <div className="divide-y border-y">
          {QUESTIONS.map((q) => <details key={q} className="group py-5"><summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-bold [&::-webkit-details-marker]:hidden">{t(`faq.${q}.q`)}<span aria-hidden className="relative size-4 shrink-0 before:absolute before:inset-x-0 before:top-1/2 before:h-0.5 before:-translate-y-1/2 before:bg-accent after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-accent group-open:after:hidden" /></summary><p className="mt-3 max-w-prose text-muted">{t(`faq.${q}.a`)}</p></details>)}
        </div>
      </section>
      <section className={cn(WRAP, 'flex flex-wrap items-center justify-between gap-8 py-24 sm:py-32')}><h2 className={cn(H2, 'max-w-3xl')}>{t('last')}</h2><a href={start.href} className={cn(buttonStyles(), 'min-h-14 px-8 text-lg')}>{start.text}</a></section>
    </SiteFrame>
  );
}
