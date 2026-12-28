'use client';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

export function AdminTabs() {
  const t = useTranslations('admin');
  const path = usePathname();
  const active = useRef<HTMLAnchorElement>(null);
  // The row can be wider than the screen.
  useEffect(() => { const el = active.current, row = el?.parentElement; if (el && row) row.scrollLeft = el.offsetLeft - row.offsetLeft - (row.clientWidth - el.offsetWidth) / 2; }, [path]);
  return (
    <nav className="mb-6 flex gap-1 overflow-x-auto border-b [scrollbar-width:none]">
      {([['tabBilling', '/admin/billing'], ['tabPayments', '/admin/payments'], ['tabWorkspaces', '/admin/workspaces'], ['tabGateways', '/admin/gateways'], ['tabAi', '/admin/ai'], ['tabEmail', '/admin/email'], ['tabGoogle', '/admin/google'], ['tabMicrosoft', '/admin/microsoft']] as const).map(([key, href]) => (
        <Link key={key} ref={path === href ? active : undefined} href={href} aria-current={path === href ? 'page' : undefined}
          className={cn('whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium', path === href ? 'border-fill text-ink' : 'border-transparent text-muted hover:text-ink')}>
          {t(key)}
        </Link>
      ))}
    </nav>
  );
}
