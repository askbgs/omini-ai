import { AuditAdmin } from '@/features/admin/audit-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminPage() { await staffOnly('view'); return <AuditAdmin />; }
