import { getLocale, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { LegalLinks } from '@/components/legal-links';
import { Logo } from '@/components/logo';
import { platform } from '@/lib/server';
import { LEGAL, UPDATED, type LegalDoc } from './content';

/** The English text counts. In Tamil and Sinhala the most important points stand above it. */
export async function LegalPage({ doc }: { doc: LegalDoc }) {
  const [t, locale, open] = await Promise.all([getTranslations('legal'), getLocale(), platform()]), d = LEGAL[doc], s = open?.seller;
  const who = s?.name || 'OmniAI', place = [s?.city, s?.country].filter(Boolean).join(', ') || 'Sri Lanka', short = locale === 'ta' || locale === 'si' ? d.short[locale] : null;
  const write = s?.email ? <a href={`mailto:${s.email}`} className="font-medium text-accent underline underline-offset-4">{s.email}</a> : <Link href="/help" className="font-medium text-accent underline underline-offset-4">the Help page in OmniAI</Link>;
  const fill = (text: string): ReactNode[] => text.split(/(\{who\}|\{place\}|\{write\}|\{terms\}|\{privacy\}|\{refunds\})/).map((x, i) => {
    if (x === '{who}') return who;
    if (x === '{place}') return place;
    if (x === '{write}') return <span key={i}>{write}</span>;
    const other = /^\{(terms|privacy|refunds)\}$/.exec(x)?.[1] as LegalDoc | undefined;
    return other ? <Link key={i} href={`/${other}`} className="font-medium text-accent underline underline-offset-4">{LEGAL[other].title}</Link> : x;
  });
  return (
    <div className="min-h-dvh">
      <header className="flex h-16 items-center border-b px-5 sm:px-8"><Link href="/" aria-label="OmniAI"><Logo /></Link></header>
      <main className="mx-auto max-w-3xl px-5 py-12 sm:py-16">
        {short && (
          <section className="mb-12 rounded-3xl bg-panel p-6 sm:p-8">
            <h2 className="text-2xl font-extrabold tracking-tight">{t(doc)}</h2>
            <p className="mt-2 text-sm text-muted">{t('short')}</p>
            <ul className="mt-5 list-disc space-y-2.5 pl-5 marker:text-accent">{short.map((x) => <li key={x}>{x}</li>)}</ul>
          </section>
        )}
        <article lang="en" className="leading-relaxed">
          <h1 className="text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">{d.title}</h1>
          <p className="mt-3 text-muted">Last updated: {UPDATED}</p>
          <p className="mt-6 text-lg">{fill(d.intro)}</p>
          {d.sections.map(([title, ...parts]) => (
            <section key={title as string} className="mt-10">
              <h2 className="text-xl font-bold tracking-tight">{title as string}</h2>
              {parts.map((p, i) => (typeof p === 'string' ? <p key={i} className="mt-3">{fill(p)}</p> : <ul key={i} className="mt-3 list-disc space-y-2 pl-5 marker:text-accent">{p.map((x) => <li key={x}>{fill(x)}</li>)}</ul>))}
            </section>
          ))}
        </article>
        <LegalLinks className="mt-14 border-t pt-6" />
      </main>
    </div>
  );
}
