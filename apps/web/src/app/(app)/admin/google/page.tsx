import { notFound } from 'next/navigation';
import { GoogleAdmin } from '@/features/admin/google-admin';
import { getMe } from '@/lib/server';

/** Hidden from everyone else. The API checks the role again on every call. */
export default async function AdminGooglePage() {
  if ((await getMe())?.user.platformRole !== 'ADMIN') notFound();
  return <GoogleAdmin />;
}
