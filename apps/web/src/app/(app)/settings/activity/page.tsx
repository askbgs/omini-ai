import { getTranslations } from 'next-intl/server';
import { AuditLog } from '@/features/security/audit-log';

export default async function ActivityPage() {
  const t = await getTranslations('audit');
  return <><p className="text-sm text-muted">{t('body')}</p><AuditLog /></>;
}
