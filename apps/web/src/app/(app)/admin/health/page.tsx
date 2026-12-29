import { HealthAdmin } from '@/features/admin/health-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminPage() { await staffOnly('view'); return <HealthAdmin />; }
