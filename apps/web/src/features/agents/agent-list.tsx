'use client';
import type { AgentItem } from '@omniai/shared';
import { Globe, Lock, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Button, ErrorNote, PageTitle, Skeleton } from '@/components/ui';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { Avatar } from './avatar';
import { TEMPLATES, type TemplateKey } from './templates';

export function AgentList() {
  const t = useTranslations();
  const { can } = useWorkspace();
  const allowed = can('agents.use');
  const { data, error, refetch } = useOrgQuery<AgentItem[]>('/agents', { enabled: allowed });
  if (!allowed) return <><PageTitle>{t('nav.agents')}</PageTitle><p className="text-muted">{t('agents.viewerOnly')}</p></>;
  return (
    <>
      <PageTitle action={<Button asChild><Link href="/agents/new"><Plus />{t('agents.new')}</Link></Button>}>{t('nav.agents')}</PageTitle>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-40" />}
      {data?.length === 0 && <p className="-mt-4 mb-8 max-w-prose text-lg text-muted">{t('agents.emptyBody')}</p>}
      {!!data?.length && (
        <ul className="mb-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((a) => (
            <li key={a.id}>
              <Link href={`/agents/${a.id}`} className="flex h-full items-start gap-4 rounded-3xl bg-panel p-5 hover:bg-raised">
                <Avatar name={a.avatar} />
                <span className="min-w-0">
                  <span className="block text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{a.name}{a.visibility === 'PRIVATE' && <Lock className="ml-1.5 inline size-3.5 text-muted" aria-label={t('agents.private')} />}{a.shared && <Globe className="ml-1.5 inline size-4 text-accent" aria-label={t('share.listed')} />}</span>
                  {a.description && <span className="mt-1 line-clamp-2 text-sm text-muted">{a.description}</span>}
                  {!a.mine && a.creator && <span className="mt-1 block text-sm text-muted">{t('agents.by', { name: a.creator })}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data && (
        <section>
          <h2 className="mb-3 text-lg font-bold">{t('agents.templates')}</h2>
          <ul className="divide-y rounded-3xl border px-2 sm:px-3">
            {(Object.keys(TEMPLATES) as TemplateKey[]).map((k) => (
              <li key={k} className="py-1.5">
                <Link href={`/agents/new?template=${k}` as never} className="flex items-center gap-4 rounded-2xl p-3 hover:bg-panel">
                  <Avatar name={TEMPLATES[k].avatar} className="size-9 rounded-xl bg-raised text-accent" />
                  <span className="min-w-0 text-sm"><span className="block text-base font-semibold">{t(`agentTemplates.${k}.name`)}</span><span className="text-muted">{t(`agentTemplates.${k}.description`)}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
