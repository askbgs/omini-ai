import { DEFAULT_LOCALE, LOCALES, type Locale } from '@omniai/shared';
import { getRequestConfig } from 'next-intl/server';
import { cookies, headers } from 'next/headers';

/** Saved choice first, then the browser's preference, then English. */
async function resolveLocale(): Promise<Locale> {
  const saved = (await cookies()).get('locale')?.value as Locale | undefined;
  if (saved && LOCALES.includes(saved)) return saved;
  const accepted = ((await headers()).get('accept-language') ?? '').split(',').map((l) => l.trim().slice(0, 2).toLowerCase());
  return (accepted.find((l) => (LOCALES as readonly string[]).includes(l)) as Locale | undefined) ?? DEFAULT_LOCALE;
}

export default getRequestConfig(async () => {
  const locale = await resolveLocale();
  const messages = (await import(`../../messages/${locale}.json`)) as { default: Record<string, unknown> };
  return { locale, messages: messages.default, timeZone: 'Asia/Colombo' };
});
