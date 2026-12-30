import type { MetadataRoute } from 'next';
import { LOCALES } from '@omniai/shared';
import { LEGAL_PAGES } from '@/components/legal-links';
import { sitePath, siteUrl, type SitePage } from '@/lib/site';

export const dynamic = 'force-dynamic';
export default function sitemap(): MetadataRoute.Sitemap {
  const url = (path: string) => new URL(path, siteUrl()).href;
  const languages = (page: SitePage) => Object.fromEntries([...LOCALES.map((l) => [l, url(sitePath(page, l))]), ['x-default', url(sitePath(page, 'en'))]]) as Record<string, string>;
  return [...(['/home', '/pricing'] as const).flatMap((page) => LOCALES.map((l) => ({ url: url(sitePath(page, l)), alternates: { languages: languages(page) } }))), ...LEGAL_PAGES.map((p) => ({ url: url(`/${p}`) }))];
}
