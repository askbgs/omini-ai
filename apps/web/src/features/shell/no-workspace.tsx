'use client';
import { useTranslations } from 'next-intl';
import { setCookie } from '@/lib/utils';
import { NewWorkspaceForm } from './shell';

export function NoWorkspace() {
  const t = useTranslations('empty');
  return (
    <main className="mx-auto max-w-sm px-5 py-20">
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      <p className="mb-6 mt-2 text-muted">{t('body')}</p>
      <NewWorkspaceForm onCreated={(id) => { setCookie('org', id); location.assign('/'); }} />
    </main>
  );
}
