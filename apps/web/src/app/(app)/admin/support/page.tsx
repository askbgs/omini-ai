import { Tickets } from '@/features/support/tickets';
import { staffOnly } from '@/lib/server';

export default async function AdminPage() { await staffOnly('support'); return <Tickets staff />; }
