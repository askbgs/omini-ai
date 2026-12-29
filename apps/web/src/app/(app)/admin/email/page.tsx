import { EmailAdmin } from '@/features/admin/email-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminEmailPage() {
  await staffOnly('settings');
  return <EmailAdmin />;
}
