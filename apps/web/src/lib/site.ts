import type { Locale } from '@omniai/shared';

/** The pages for visitors, under one address in each language. English has none of its own: "/" also greets people in the language of their browser. */
export type SitePage = '/home' | '/pricing';
export const sitePath = (page: SitePage, locale: Locale) => { const at = `${locale === 'en' ? '' : `/${locale}`}${page === '/home' ? '' : page}`; return at || '/'; };

export function siteRoute(pathname: string, signedIn: boolean): { page: SitePage; locale: Locale | null } | null {
  const m = /^(?:\/(ta|si))?(\/pricing|\/home)?\/?$/.exec(pathname);
  if (!m) return null;
  const locale = (m[1] as Locale | undefined) ?? null, page = (m[2] as SitePage | undefined) ?? '/home';
  return !locale && !m[2] && signedIn ? null : { page, locale };
}
export const siteUrl = () => new URL(process.env.APP_URL ?? 'http://localhost:3000');
