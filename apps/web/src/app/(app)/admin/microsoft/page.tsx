import { MicrosoftAdmin } from '@/features/admin/microsoft-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminMicrosoftPage() {
  await staffOnly('settings');
  return <MicrosoftAdmin />;
}
