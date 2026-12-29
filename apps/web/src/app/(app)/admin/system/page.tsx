import { SystemAdmin } from '@/features/admin/system-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminPage() { await staffOnly('settings'); return <SystemAdmin />; }
