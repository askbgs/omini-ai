import { GatewaysAdmin } from '@/features/admin/gateways-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminPage() {
  await staffOnly('billing');
  return <GatewaysAdmin />;
}
