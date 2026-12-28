'use client';
import type { KnowledgeBaseItem } from '@omniai/shared';
import { BookOpen, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Dialog, EmptyState, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { KnowledgeForm } from './knowledge-form';

export function KnowledgeList() {
  const t = useTranslations();
  const router = useRouter();
  const { can } = useWorkspace();
  const allowed = can('knowledge.use');
  const { data, error, refetch } = useOrgQuery<KnowledgeBaseItem[]>('/knowledge-bases', { enabled: allowed });
  const [creating, setCreating] = useState(false);
  const button = <Button onClick={() => setCreating(true)}><Plus />{t('knowledge.new')}</Button>;
  if (!allowed) return <><PageTitle>{t('nav.knowledge')}</PageTitle><p className="text-muted">{t('knowledge.viewerOnly')}</p></>;
  return (
    <>
      <PageTitle action={data?.length ? button : undefined}>{t('nav.knowledge')}</PageTitle>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-40" />}
      {data?.length === 0 && <EmptyState title={t('knowledge.emptyTitle')} body={t('knowledge.emptyBody')} action={button} />}
      {!!data?.length && (
        <ul className="divide-y rounded-3xl bg-panel px-2 sm:px-3">
          {data.map((b) => (
            <li key={b.id} className="py-2">
              <Link href={`/knowledge/${b.id}`} className="flex items-center gap-4 rounded-2xl p-3 hover:bg-raised">
                <BookOpen className="size-6 shrink-0 text-accent" />
                <span className="min-w-0 flex-1"><span className="block text-lg font-semibold [overflow-wrap:anywhere]">{b.name}</span>{b.description && <span className="line-clamp-1 text-sm text-muted">{b.description}</span>}</span>
                <span className="shrink-0 text-right text-sm text-muted">{t('knowledge.count', { count: b.documents })}{b.ready < b.documents && <span className="block">{t('knowledge.readyCount', { count: b.ready })}</span>}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={creating} onOpenChange={setCreating} title={t('knowledge.new')}><KnowledgeForm onSaved={(id) => router.push(`/knowledge/${id}`)} /></Dialog>
    </>
  );
}
