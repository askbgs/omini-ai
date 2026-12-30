import type { Locale } from '@omniai/shared';
import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import type { ReactNode } from 'react';
import { ErrorWatch } from '@/components/error-watch';
import { Providers } from '@/components/providers';
import { preview } from '@/features/site/preview';
import { siteUrl } from '@/lib/site';
import './globals.css';

const TEXTS = { site: ['site', 'common', 'errors', 'plans', 'billing', 'legal'], agent: ['visitor', 'common', 'errors', 'validation'] };

// A function, because the address is only known where the app runs. Most pages belong to people who are signed in, so only the public ones open themselves to search engines.
export async function generateMetadata(): Promise<Metadata> {
  const [locale, t] = await Promise.all([getLocale() as Promise<Locale>, getTranslations('site')]);
  return {
    metadataBase: siteUrl(), title: { default: 'OmniAI', template: '%s · OmniAI' }, description: t('meta.homeText'), robots: { index: false }, applicationName: 'OmniAI',
    ...preview(locale, t('meta.homeTitle'), t('meta.homeText')),
  };
}
export const viewport: Viewport = { themeColor: '#000000' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  // Set by the proxy on pages for visitors. A shared agent stands on other people's websites, which are mostly light.
  const kind = (await headers()).get('x-site'), theme = kind === 'agent' || (await cookies()).get('theme')?.value === 'light' ? 'light' : 'dark';
  // All texts weigh as much as a picture. Visitors, often on a phone, only get those of the page they see.
  const all = kind ? await getMessages() : null, messages = all && Object.fromEntries(TEXTS[kind === 'agent' ? 'agent' : 'site'].map((k) => [k, all[k as keyof typeof all]]));
  return (
    <html lang={locale} data-theme={theme}>
      <body>
        <NextIntlClientProvider {...(messages && { messages })}>
          <Providers>{children}</Providers>
          <ErrorWatch />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
