import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Button } from '@/components/ui';

export default async function NotFound() {
  const t = await getTranslations();
  return (
    <main className="mx-auto max-w-md px-5 py-24">
      <h1 className="mb-6 text-2xl font-bold">{t('errors.notFoundTitle')}</h1>
      <Button asChild><Link href="/">{t('modules.back')}</Link></Button>
    </main>
  );
}
