'use client';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

export function AdminTabs() {
  const t = useTranslations('admin');
  const path = usePathname();
  return (
    <nav className="mb-6 flex gap-1 overflow-x-auto border-b">
      {([['tabAi', '/admin/ai'], ['tabEmail', '/admin/email'], ['tabGoogle', '/admin/google'], ['tabMicrosoft', '/admin/microsoft']] as const).map(([key, href]) => (
        <Link key={key} href={href} aria-current={path === href ? 'page' : undefined}
          className={cn('whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium', path === href ? 'border-fill text-ink' : 'border-transparent text-muted hover:text-ink')}>
          {t(key)}
        </Link>
      ))}
    </nav>
  );
}
