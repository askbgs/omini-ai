'use client';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui';

export default function ErrorPage() {
  const t = useTranslations();
  return (
    <main className="mx-auto max-w-md px-5 py-24">
      <h1 className="text-2xl font-bold">{t('errors.pageTitle')}</h1>
      <p className="mb-6 mt-2 text-muted">{t('errors.INTERNAL')}</p>
      <Button onClick={() => location.reload()}>{t('common.retry')}</Button>
    </main>
  );
}
