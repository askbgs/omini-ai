'use client';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Button, EmptyState, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { useWorkspace } from '@/features/shell/workspace';
import { cn } from '@/lib/utils';
import { metaWords, useNumbers } from './data';

export function WaTabs({ className }: { className?: string }) {
  const t = useTranslations('wa.tabs');
  const path = usePathname();
  const { can } = useWorkspace();
  const tabs = [['inbox', '/whatsapp'], ['contacts', '/whatsapp/contacts'], ['templates', '/whatsapp/templates'], ['analytics', '/whatsapp/analytics'], ...(can('whatsapp.manage') ? [['setup', '/whatsapp/setup'] as const] : [])] as const;
  return (
    <nav aria-label="WhatsApp" className={cn('flex gap-1 overflow-x-auto border-b [scrollbar-width:none]', className)}>
      {tabs.map(([key, href]) => <Link key={key} href={href} aria-current={path === href ? 'page' : undefined} className={cn('whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium', path === href ? 'border-fill text-ink' : 'border-transparent text-muted hover:text-ink')}>{t(key)}</Link>)}
    </nav>
  );
}

/** Every page but the setup needs a connected number first. */
export function WaFrame({ title, action, children, setup }: { title: string; action?: ReactNode; children: ReactNode; setup?: boolean }) {
  const t = useTranslations('wa');
  const { can } = useWorkspace();
  return (
    <>
      <PageTitle action={action}>{title}</PageTitle>
      <WaTabs className="-mt-3 mb-7" />
      {!can(setup ? 'whatsapp.manage' : 'whatsapp.use') ? <p className="text-muted">{t(setup ? 'managersOnly' : 'viewerOnly')}</p> : setup ? children : <Connected>{children}</Connected>}
    </>
  );
}

export function Connected({ children, className }: { children: ReactNode; className?: string }) {
  const t = useTranslations('wa');
  const { can } = useWorkspace();
  const { data, error, refetch } = useNumbers();
  if (error) return <div className={className}><ErrorNote error={error} onRetry={() => void refetch()} /></div>;
  if (!data) return <div className={className}><Skeleton className="h-60 rounded-3xl" /></div>;
  if (!data.length) return <div className={className}><EmptyState title={t('notConnected')} body={t(can('whatsapp.manage') ? 'notConnectedBody' : 'askManager')} action={can('whatsapp.manage') && <Button asChild><Link href="/whatsapp/setup">{t('connect')}</Link></Button>} /></div>;
  return children;
}

export function MetaErrorNote({ error }: { error: unknown }) {
  const t = useTranslations('wa');
  const words = metaWords(error);
  return <div className="space-y-1.5"><ErrorNote error={error} />{words && <p className="text-sm text-muted [overflow-wrap:anywhere]">{t('metaSays', { words })}</p>}</div>;
}
