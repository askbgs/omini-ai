'use client';
import type { AssistantOverview } from '@omniai/shared';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { PageTitle } from '@/components/ui';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { cn } from '@/lib/utils';

const TABS = [['chat', '/assistant'], ['plan', '/assistant/plan'], ['routines', '/assistant/routines'], ['memory', '/assistant/memory'], ['settings', '/assistant/settings']] as const;

export const useAssistant = () => useOrgQuery<AssistantOverview>('/assistant');

export function AssistantTabs({ className }: { className?: string }) {
  const t = useTranslations();
  const path = usePathname();
  const active = useRef<HTMLAnchorElement>(null);
  // On a phone the row is wider than the screen.
  useEffect(() => { const el = active.current, row = el?.parentElement; if (el && row) row.scrollLeft = el.offsetLeft - row.offsetLeft - (row.clientWidth - el.offsetWidth) / 2; }, [path]);
  return (
    <nav aria-label={t('nav.assistant')} className={cn('flex gap-1 overflow-x-auto border-b [scrollbar-width:none]', className)}>
      {TABS.map(([key, href]) => <Link key={key} ref={path === href ? active : undefined} href={href} aria-current={path === href ? 'page' : undefined} className={cn('whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium', path === href ? 'border-fill text-ink' : 'border-transparent text-muted hover:text-ink')}>{t(`asst.tabs.${key}`)}</Link>)}
    </nav>
  );
}

export function AssistantFrame({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const t = useTranslations('asst');
  const { can } = useWorkspace();
  return (
    <>
      <PageTitle action={can('assistant.use') && action}>{title}</PageTitle>
      <AssistantTabs className="-mt-3 mb-7" />
      {can('assistant.use') ? children : <p className="text-muted">{t('viewerOnly')}</p>}
    </>
  );
}
