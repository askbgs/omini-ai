import { JobsAdmin } from '@/features/admin/jobs-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminPage() { await staffOnly('view'); return <JobsAdmin />; }
