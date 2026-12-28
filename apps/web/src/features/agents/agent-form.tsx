'use client';
import { AGENT_AVATARS, AGENT_TOOLS, agentSchema, type AgentAvatar, type AgentConfig, type AgentDetail, type AgentItem, type AgentTool, type ChatModel, type KnowledgeBaseItem, type Visibility } from '@omniai/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Button, Card, CheckRow, ErrorNote, Field, PageTitle, SelectField, Skeleton, TextArea } from '@/components/ui';
import { LANGUAGE_NAMES } from '@/components/language';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';
import { AVATARS } from './avatar';
import { isTemplate, TEMPLATES } from './templates';

type Input = { name: string; description: string; avatar: AgentAvatar; visibility: Visibility; config: AgentConfig };
const useModels = () => useQuery({ queryKey: ['models'], queryFn: () => api<ChatModel[]>('/ai/models') });

export function NewAgent({ template, copyOf }: { template?: string; copyOf?: string }) {
  const t = useTranslations();
  const models = useModels();
  const source = useOrgQuery<AgentDetail>(`/agents/${copyOf}`, { enabled: !!copyOf });
  const error = models.error ?? source.error;
  const first = models.data?.find((m) => m.isDefault && m.tools) ?? models.data?.find((m) => m.tools) ?? models.data?.[0];
  const starter = isTemplate(template) ? template : null;
  const initial = (): Input => {
    if (source.data) return { name: t('agents.copyOf', { name: source.data.name }).slice(0, 80), description: source.data.description, avatar: source.data.avatar, visibility: 'PRIVATE', config: source.data.config };
    return {
      name: starter ? t(`agentTemplates.${starter}.name`) : '', description: starter ? t(`agentTemplates.${starter}.description`) : '', avatar: starter ? TEMPLATES[starter].avatar : 'bot', visibility: 'PRIVATE',
      config: {
        instructions: starter ? t(`agentTemplates.${starter}.instructions`) : '', modelId: first?.id ?? '', temperature: null, language: 'auto', knowledgeBaseIds: [], tools: starter ? [...TEMPLATES[starter].tools] : [],
        apiHosts: [], delegateIds: [], approveAll: false, maxSteps: 8, timeoutSec: 180, maxCredits: 50,
      },
    };
  };
  return (
    <Frame title={t('agents.new')} back="/agents" backLabel={t('nav.agents')} error={error} loading={!models.data || (!!copyOf && !source.data)}>
      {() => (models.data!.length ? <AgentForm initial={initial()} models={models.data!} suggestKnowledge={!!starter && TEMPLATES[starter].needsKnowledge} /> : <p className="text-muted">{t('chat.noModelsBody')}</p>)}
    </Frame>
  );
}

export function EditAgent({ id }: { id: string }) {
  const t = useTranslations();
  const models = useModels();
  const { data, error } = useOrgQuery<AgentDetail>(`/agents/${id}`, { refetchOnWindowFocus: false });
  return (
    <Frame title={t('agents.edit')} back={`/agents/${id}`} backLabel={data?.name ?? t('nav.agents')} error={error ?? models.error} loading={!data || !models.data}>
      {() => <AgentForm key={data!.version} agent={data} initial={{ name: data!.name, description: data!.description, avatar: data!.avatar, visibility: data!.visibility, config: data!.config }} models={models.data!} />}
    </Frame>
  );
}

function Frame({ title, back, backLabel, error, loading, children }: { title: string; back: string; backLabel: string; error: unknown; loading: boolean; children: () => ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl">
      <Link href={back as never} className="mb-4 inline-flex items-center gap-2 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="size-4" />{backLabel}</Link>
      <PageTitle>{title}</PageTitle>
      {error ? <ErrorNote error={error} /> : loading ? <Skeleton className="h-96" /> : children()}
    </div>
  );
}

function AgentForm({ agent, initial, models, suggestKnowledge }: { agent?: AgentDetail; initial: Input; models: ChatModel[]; suggestKnowledge?: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const toast = useToast();
  const client = useQueryClient();
  const { org, me, can } = useWorkspace();
  const bases = useOrgQuery<KnowledgeBaseItem[]>('/knowledge-bases', { enabled: can('knowledge.use') });
  const others = useOrgQuery<AgentItem[]>('/agents');
  const [hosts, setHosts] = useState(initial.config.apiHosts.join(', '));
  const form = useApiForm<Input, { id: string } | undefined>({
    schema: agentSchema as never, defaultValues: initial,
    submit: (body) => api(agent ? `/agents/${agent.id}` : '/agents', { method: agent ? 'PATCH' : 'POST', body, org: org.id }),
    onSuccess: async (created) => {
      await client.invalidateQueries({ queryKey: ['org', org.id] });
      toast(t('common.saved'));
      router.push(`/agents/${agent?.id ?? created!.id}`);
    },
  });
  const { watch, setValue } = form;
  const values = watch();
  const c = values.config;
  const toggle = <K extends 'tools' | 'knowledgeBaseIds' | 'delegateIds'>(key: K, item: AgentConfig[K][number], on: boolean) =>
    setValue(`config.${key}` as 'config.tools', (on ? [...c[key], item] : (c[key] as string[]).filter((x) => x !== item)) as AgentTool[], { shouldDirty: true });
  const model = models.find((m) => m.id === c.modelId);
  const usesTools = c.tools.length + c.knowledgeBaseIds.length + c.delegateIds.length > 0;
  const hostError = (form.formState.errors.config?.apiHosts as { message?: string; root?: { message?: string } } | { message?: string }[] | undefined);
  const delegates = others.data?.filter((a) => a.id !== agent?.id) ?? [];
  const invalid = form.formState.isSubmitted && !form.formState.isValid;

  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      <Card>
        <div className="space-y-5">
          <Field label={t('agents.name')} {...form.field('name')} />
          <Field label={t('agents.description')} hint={t('agents.descriptionHint')} {...form.field('description')} />
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t('agents.picture')}</legend>
            <div className="flex flex-wrap gap-2">
              {AGENT_AVATARS.map((a) => {
                const Icon = AVATARS[a];
                return (
                  <label key={a} className={cn('grid size-11 cursor-pointer place-items-center rounded-2xl bg-raised text-muted hover:text-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent', values.avatar === a && 'bg-fill text-on-fill hover:text-on-fill')}>
                    <input type="radio" className="sr-only" name="avatar" aria-label={a} checked={values.avatar === a} onChange={() => setValue('avatar', a)} /><Icon className="size-5" />
                  </label>
                );
              })}
            </div>
          </fieldset>
        </div>
      </Card>

      <Card title={t('agents.behaviour')}>
        <div className="space-y-5">
          <TextArea label={t('agents.instructions')} hint={t('agents.instructionsHint')} rows={7} className="max-h-[60vh] min-h-40" {...form.field('config.instructions')} />
          <div className="grid gap-5 sm:grid-cols-2">
            <SelectField label={t('chat.model')} value={c.modelId} onChange={(e) => setValue('config.modelId', e.target.value, { shouldValidate: true })}>
              {!model && <option value={c.modelId}>{t('errors.MODEL_UNAVAILABLE')}</option>}
              {models.map((m) => <option key={m.id} value={m.id} disabled={usesTools && !m.tools}>{m.maker}: {m.name}{!m.tools ? ` (${t('agents.noTools')})` : ''}</option>)}
            </SelectField>
            <SelectField label={t('agents.language')} value={c.language} onChange={(e) => setValue('config.language', e.target.value as AgentConfig['language'])}>
              <option value="auto">{t('agents.languageAuto')}</option>
              {(['en', 'ta', 'si'] as const).map((l) => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}
            </SelectField>
            <SelectField label={t('agents.style')} value={c.temperature === null ? '' : String(c.temperature)} onChange={(e) => setValue('config.temperature', e.target.value === '' ? null : Number(e.target.value))}>
              <option value="">{t('agents.styleDefault')}</option><option value="0.2">{t('agents.stylePrecise')}</option><option value="1">{t('agents.styleCreative')}</option>
              {c.temperature !== null && ![0.2, 1].includes(c.temperature) && <option value={String(c.temperature)}>{c.temperature}</option>}
            </SelectField>
          </div>
          {model && usesTools && !model.tools && <p role="alert" className="text-sm text-bad">{t('errors.MODEL_NO_TOOLS')}</p>}
        </div>
      </Card>

      {can('knowledge.use') && (
        <Card title={t('nav.knowledge')}>
          <p className="-mt-2 mb-3 text-sm text-muted">{t(suggestKnowledge && !c.knowledgeBaseIds.length ? 'agents.knowledgeSuggested' : 'agents.knowledgeHint')}</p>
          {bases.data?.length === 0 && <Button asChild variant="secondary" size="sm"><Link href="/knowledge">{t('knowledge.new')}</Link></Button>}
          <div className="-mx-3">{bases.data?.map((b) => <CheckRow key={b.id} title={b.name} body={t('knowledge.count', { count: b.documents })} checked={c.knowledgeBaseIds.includes(b.id)} onChange={(e) => toggle('knowledgeBaseIds', b.id, e.target.checked)} />)}</div>
        </Card>
      )}

      <Card title={t('agents.tools')}>
        <div className="-mx-3 -mt-2">
          {AGENT_TOOLS.map((k) => (
            <CheckRow key={k} title={t(`agentTools.${k}.name`)} checked={c.tools.includes(k)} onChange={(e) => toggle('tools', k, e.target.checked)}
              body={<>{t(`agentTools.${k}.body`)}{k === 'email' && !me.emailEnabled && <span className="block text-accent">{t('agentTools.email.off')}</span>}</>} />
          ))}
        </div>
        {c.tools.includes('api') && (
          <div className="mt-2">
            <Field label={t('agents.hosts')} hint={t('agents.hostsHint')} placeholder="api.example.lk" value={hosts} error={hostError ? (Array.isArray(hostError) ? 'host' : (hostError.message ?? 'host')) : undefined}
              onChange={(e) => { setHosts(e.target.value); setValue('config.apiHosts', e.target.value.split(/[\s,]+/).filter(Boolean), { shouldValidate: form.formState.isSubmitted }); }} />
          </div>
        )}
      </Card>

      {delegates.length > 0 && (
        <Card title={t('agents.team')}>
          <p className="-mt-2 mb-3 text-sm text-muted">{t('agents.teamHint')}</p>
          <div className="-mx-3">{delegates.map((a) => <CheckRow key={a.id} title={a.name} body={a.description} checked={c.delegateIds.includes(a.id)} disabled={!c.delegateIds.includes(a.id) && c.delegateIds.length >= 5} onChange={(e) => toggle('delegateIds', a.id, e.target.checked)} />)}</div>
        </Card>
      )}

      <Card title={t('agents.limits')}>
        <div className="grid gap-4 sm:grid-cols-3 [&>div]:flex [&>div]:flex-col [&>div]:justify-end">
          <Field label={t('agents.maxCredits')} inputMode="numeric" {...form.field('config.maxCredits')} />
          <Field label={t('agents.maxSteps')} inputMode="numeric" {...form.field('config.maxSteps')} />
          <Field label={t('agents.timeout')} inputMode="numeric" {...form.field('config.timeoutSec')} />
        </div>
        <div className="-mx-3 mt-3">
          <CheckRow title={t('agents.approveAll')} body={t('agents.approveAllHint')} {...form.register('config.approveAll')} />
          <CheckRow title={t('agents.share')} body={t('agents.shareHint', { name: org.name })} checked={values.visibility === 'WORKSPACE'} disabled={!!agent && !agent.mine && agent.visibility === 'WORKSPACE'} onChange={(e) => setValue('visibility', e.target.checked ? 'WORKSPACE' : 'PRIVATE')} />
        </div>
      </Card>

      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      {invalid && !form.mutation.error && <p role="alert" className="text-sm text-bad">{t('errors.VALIDATION_FAILED')}</p>}
      <div className="flex flex-wrap items-center gap-3 pb-6">
        <Button type="submit" busy={form.mutation.isPending}>{t(agent ? 'agents.save' : 'agents.create')}</Button>
        {agent && <p className="text-sm text-muted">{t('agents.versionHint')}</p>}
      </div>
    </form>
  );
}
