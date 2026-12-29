import { ErrorsAdmin } from '@/features/admin/errors-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminPage() { await staffOnly('view'); return <ErrorsAdmin />; }
