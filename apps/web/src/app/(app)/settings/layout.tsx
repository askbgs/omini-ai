import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { PageTitle } from '@/components/ui';
import { SettingsTabs } from '@/features/settings/tabs';

export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations('nav');
  return <><PageTitle>{t('settings')}</PageTitle><SettingsTabs /><div className="max-w-2xl space-y-4">{children}</div></>;
}
