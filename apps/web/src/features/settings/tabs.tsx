'use client';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useWorkspace } from '@/features/shell/workspace';
import { cn } from '@/lib/utils';

export function SettingsTabs() {
  const t = useTranslations('settings');
  const path = usePathname();
  const { can } = useWorkspace();
  const tabs = [
    { key: 'profile', href: '/settings' },
    { key: 'security', href: '/settings/security' },
    ...(can('org.update') ? [{ key: 'workspace', href: '/settings/workspace' } as const] : []),
    { key: 'members', href: '/settings/members' },
    { key: 'roles', href: '/settings/roles' },
    ...(can('audit.read') ? [{ key: 'activity', href: '/settings/activity' } as const] : []),
  ] as const;
  return (
    <nav className="mb-6 flex gap-1 overflow-x-auto border-b [scrollbar-width:none]">
      {tabs.map(({ key, href }) => (
        <Link key={key} href={href as never} aria-current={path === href ? 'page' : undefined}
          className={cn('-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium', path === href ? 'border-fill text-ink' : 'border-transparent text-muted hover:text-ink')}>
          {t(key)}
        </Link>
      ))}
    </nav>
  );
}
