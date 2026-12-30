import type { Locale } from '@omniai/shared';
import type { Metadata } from 'next';
import en from '@/assets/previews/en.png';
import si from '@/assets/previews/si.png';
import ta from '@/assets/previews/ta.png';
import { sitePath, type SitePage } from '@/lib/site';

const PICTURES = { en, ta, si }, REGION: Record<Locale, string> = { en: 'en_US', ta: 'ta_LK', si: 'si_LK' };

/** What WhatsApp, Facebook and others show under a shared link. The picture is ready-made: services that draw one cannot join Tamil and Sinhala letters. */
export const preview = (locale: Locale, title: string, description: string, url?: string): Pick<Metadata, 'openGraph' | 'twitter'> => ({
  openGraph: { type: 'website', siteName: 'OmniAI', title, description, locale: REGION[locale], ...(url && { url }), images: [{ url: PICTURES[locale].src, width: PICTURES[locale].width, height: PICTURES[locale].height, alt: title }] },
  twitter: { card: 'summary_large_image', title, description, images: [PICTURES[locale].src] },
});

/** For a page that search engines may list, with its brothers in the other languages. */
export const listed = (page: SitePage, locale: Locale, title: string, description: string): Metadata => ({
  title: { absolute: title }, description, robots: { index: true, follow: true },
  alternates: { canonical: sitePath(page, locale), languages: { en: sitePath(page, 'en'), ta: sitePath(page, 'ta'), si: sitePath(page, 'si'), 'x-default': sitePath(page, 'en') } },
  ...preview(locale, title, description, sitePath(page, locale)),
});
