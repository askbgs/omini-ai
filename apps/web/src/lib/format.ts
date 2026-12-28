'use client';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';

/** Dates follow the interface language; digits stay in the 500,000 form used on Sri Lankan bills. */
export function useFormat() {
  const locale = useLocale();
  const t = useTranslations('time');
  return useMemo(() => {
    const number = new Intl.NumberFormat('en-LK', { maximumFractionDigits: 3 });
    const signed = new Intl.NumberFormat('en-LK', { maximumFractionDigits: 3, signDisplay: 'exceptZero' });
    // Chrome ships no Sinhala date names and would fall back to English, so use 2026-12-28 08:30 there.
    const supported = Intl.DateTimeFormat.supportedLocalesOf(locale).length > 0;
    const date = new Intl.DateTimeFormat(supported ? `${locale}-LK` : 'sv-SE', { dateStyle: supported ? 'medium' : 'short', timeStyle: 'short' });
    const of = supported ? `${locale}-LK` : 'sv-SE';
    const clock = new Intl.DateTimeFormat(of, { timeStyle: 'short' });
    const day = new Intl.DateTimeFormat(of, { dateStyle: supported ? 'full' : 'short' });
    const dayLong = new Intl.DateTimeFormat(of, { dateStyle: supported ? 'medium' : 'short' });
    const dayShort = new Intl.DateTimeFormat(of, supported ? { day: 'numeric', month: 'short' } : { day: '2-digit', month: '2-digit' });
    return {
      number: (n: number) => number.format(n),
      signed: (n: number) => signed.format(n),
      money: (cents: number, currency: 'LKR' | 'USD') =>
        new Intl.NumberFormat('en-LK', { style: 'currency', currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100),
      date: (iso: string) => date.format(new Date(iso)),
      time: (iso: string) => clock.format(new Date(iso)),
      day: (iso: string) => day.format(new Date(iso)),
      dayLong: (iso: string) => dayLong.format(new Date(iso)),
      dayShort: (iso: string) => dayShort.format(new Date(iso)),
      ago: (iso: string) => {
        const minutes = (new Date(iso).getTime() - Date.now()) / 60_000;
        const size = Math.abs(minutes);
        if (size < 1) return t('now');
        if (minutes > 0) return size < 1440 ? t('inHours', { n: Math.ceil(size / 60) }) : t('inDays', { n: Math.round(size / 1440) });
        if (size < 60) return t('minutesAgo', { n: Math.floor(size) });
        return size < 1440 ? t('hoursAgo', { n: Math.floor(size / 60) }) : t('daysAgo', { n: Math.floor(size / 1440) });
      },
    };
  }, [locale, t]);
}
