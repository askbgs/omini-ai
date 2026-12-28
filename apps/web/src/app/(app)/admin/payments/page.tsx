import { notFound } from 'next/navigation';
import { PaymentsAdmin } from '@/features/admin/payments-admin';
import { getMe } from '@/lib/server';

/** Hidden from everyone else. The API checks the role again on every call. */
export default async function AdminPage() {
  if ((await getMe())?.user.platformRole !== 'ADMIN') notFound();
  return <PaymentsAdmin />;
}
