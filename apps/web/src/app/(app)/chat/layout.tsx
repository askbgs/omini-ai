'use client';
import { useTranslations } from 'next-intl';
import { ChatStudio } from '@/features/chat/chat-studio';
import { useWorkspace } from '@/features/shell/workspace';

/** The studio lives in the layout so that opening another chat does not interrupt a running reply. */
export default function ChatLayout() {
  const t = useTranslations('chat');
  const { can, org } = useWorkspace();
  if (!can('chat.use')) return <p className="mx-auto max-w-md px-5 py-20">{t('viewerOnly')}</p>;
  return <ChatStudio key={org.id} />;
}
