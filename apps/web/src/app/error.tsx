'use client';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { Button } from '@/components/ui';
import { reportError } from '@/lib/report-error';

export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  const t = useTranslations();
  // One with a digest happened on the server, which has reported it already.
  useEffect(() => { if (!error.digest) reportError(error); }, [error]);
  return (
    <main className="mx-auto max-w-md px-5 py-24">
      <h1 className="text-2xl font-bold">{t('errors.pageTitle')}</h1>
      <p className="mb-6 mt-2 text-muted">{t('errors.INTERNAL')}</p>
      <Button onClick={() => location.reload()}>{t('common.retry')}</Button>
    </main>
  );
}
