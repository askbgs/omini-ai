import { UsersAdmin } from '@/features/admin/users-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminPage() { await staffOnly('view'); return <UsersAdmin />; }
