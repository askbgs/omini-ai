import { notFound } from 'next/navigation';
import { AiAdmin } from '@/features/admin/ai-admin';
import { getMe } from '@/lib/server';

/** Hidden from everyone else. The API checks the role again on every call. */
export default async function AdminAiPage() {
  if ((await getMe())?.user.platformRole !== 'ADMIN') notFound();
  return <AiAdmin />;
}
