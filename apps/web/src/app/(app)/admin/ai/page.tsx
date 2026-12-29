import { AiAdmin } from '@/features/admin/ai-admin';
import { staffOnly } from '@/lib/server';

export default async function AdminAiPage() {
  await staffOnly('settings');
  return <AiAdmin />;
}
