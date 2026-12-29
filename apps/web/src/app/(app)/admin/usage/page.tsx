import { UsageAdmin } from '@/features/admin/usage-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminPage() { await staffOnly('billing'); return <UsageAdmin />; }
