import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { ErrorWatch } from '@/components/error-watch';
import { Providers } from '@/components/providers';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'OmniAI', template: '%s · OmniAI' },
  description: 'One Platform. Every AI. Unlimited Possibilities.',
  robots: { index: false },
};
export const viewport: Viewport = { themeColor: '#000000' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const theme = (await cookies()).get('theme')?.value === 'light' ? 'light' : 'dark';
  return (
    <html lang={locale} data-theme={theme}>
      <body>
        <NextIntlClientProvider>
          <Providers>{children}</Providers>
          <ErrorWatch />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
