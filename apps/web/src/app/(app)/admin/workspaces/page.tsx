import { WorkspacesAdmin } from '@/features/admin/workspaces-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminPage() {
  await staffOnly('view');
  return <WorkspacesAdmin />;
}
