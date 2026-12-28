import { notFound } from 'next/navigation';
import { EmailAdmin } from '@/features/admin/email-admin';
import { getMe } from '@/lib/server';

/** Hidden from everyone else. The API checks the role again on every call. */
export default async function AdminEmailPage() {
  if ((await getMe())?.user.platformRole !== 'ADMIN') notFound();
  return <EmailAdmin />;
}
