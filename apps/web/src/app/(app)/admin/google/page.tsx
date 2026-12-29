import { GoogleAdmin } from '@/features/admin/google-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminGooglePage() {
  await staffOnly('settings');
  return <GoogleAdmin />;
}
