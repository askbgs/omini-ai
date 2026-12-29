import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { TwoStepCard } from '@/features/security/two-step';
import { staffOnly } from '@/lib/server';

/** Hidden from everyone else. The API checks the rights again on every call. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const me = await staffOnly('view');
  if (!me.twoStepMissing) return children;
  const t = await getTranslations('security');
  return <div className="max-w-2xl"><h1 className="mb-6 text-3xl font-extrabold tracking-tight">{t('wall')}</h1><TwoStepCard /></div>;
}
