'use client';
import { useTranslations } from 'next-intl';
import { PageTitle } from '@/components/ui';
import { AuditLog } from '@/features/security/audit-log';
import { useStaff } from './staff';

export function AuditAdmin() {
  const t = useTranslations('audit');
  const may = useStaff();
  return <><PageTitle>{t('platformTitle')}</PageTitle><p className="-mt-4 mb-6 max-w-prose text-muted">{t('platformBody')}</p><AuditLog platform canExport={may('users')} /></>;
}
