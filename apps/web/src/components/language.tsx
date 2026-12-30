'use client';
import type { Locale } from '@omniai/shared';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { setCookie } from '@/lib/utils';

export function useSwitchLanguage() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return {
    pending,
    switchTo: (locale: Locale) => {
      setCookie('locale', locale);
      start(() => router.refresh());
    },
  };
}
