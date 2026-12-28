'use client';
import type { SharedConversation } from '@omniai/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Logo } from '@/components/logo';
import { Button, ErrorNote, Skeleton } from '@/components/ui';
import { Markdown } from '@/features/chat/markdown';
import { api, ApiError } from '@/lib/api';

export default function SharedPage() {
  const t = useTranslations();
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setToken(location.hash.slice(1));
    read();
    addEventListener('hashchange', read);
    return () => removeEventListener('hashchange', read);
  }, []);
  const { data, error, refetch } = useQuery({
    queryKey: ['shared', token], enabled: token !== null,
    queryFn: () => api<SharedConversation>('/shared-chats/open', { method: 'POST', body: { token } }),
  });
  const code = error instanceof ApiError ? error.code : null;
  return (
    <div className="min-h-dvh">
      <header className="flex h-16 items-center border-b px-5 sm:px-8"><Link href="/"><Logo /></Link></header>
      <main className="mx-auto max-w-3xl px-5 py-10">
        {!data && !error && <Skeleton className="h-40" />}
        {code === 'NOT_FOUND' || code === 'VALIDATION_FAILED' ? <p>{t('chat.sharedMissing')}</p>
          : code === 'UNAUTHENTICATED' ? <div className="space-y-5"><p>{t('errors.UNAUTHENTICATED')}</p><Button asChild><Link href={`/login?next=${encodeURIComponent(`/share#${token}`)}`}>{t('auth.login.submit')}</Link></Button></div>
          : error && <ErrorNote error={error} onRetry={() => void refetch()} />}
        {data && <>
          <p className="text-sm text-muted">{t('chat.sharedChat')}</p>
          <h1 className="mb-8 mt-1 text-2xl font-bold tracking-tight [overflow-wrap:anywhere]">{data.title}</h1>
          <div className="space-y-7">
            {data.messages.map((m) => (
              <article key={m.id}>
                <p className="mb-1.5 text-sm font-medium text-muted">{m.role === 'USER' ? t('chat.you') : m.modelName}</p>
                {m.role === 'USER' ? <p className="whitespace-pre-wrap rounded-2xl bg-raised px-4 py-3 [overflow-wrap:anywhere]">{m.content}</p> : <Markdown text={m.content} />}
              </article>
            ))}
          </div>
        </>}
      </main>
    </div>
  );
}
