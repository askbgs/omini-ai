'use client';
import { aiSettingsInputSchema, providerKeySchema, type AdminAiOverview, type AdminModelItem, type AdminSpeech, type AiSettingsInput, type EmbeddingModelItem } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useState } from 'react';
import { Button, Card, ConfirmDialog, controlStyles, ErrorNote, Field, PageTitle, SelectField, Skeleton, useErrorText } from '@/components/ui';
import { MediaModels } from './media-models';
import { AdminTabs } from './tabs';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';

const KEY = ['admin', 'ai'];
const useReload = () => { const c = useQueryClient(); return () => Promise.all([c.invalidateQueries({ queryKey: KEY }), c.invalidateQueries({ queryKey: ['models'] })]); };

function ProviderCard({ provider }: { provider: AdminAiOverview['provider'] }) {
  const t = useTranslations('admin');
  const format = useFormat();
  const toast = useToast();
  const reload = useReload();
  const [removing, setRemoving] = useState(false);
  const form = useApiForm<{ apiKey: string }>({
    schema: providerKeySchema, defaultValues: { apiKey: '' }, submit: (body) => api('/admin/ai/key', { method: 'PUT', body }),
    onSuccess: () => { form.reset(); toast(t('keyWorks')); reload(); },
  });
  const sync = useMutation({ mutationFn: () => api<{ total: number; added: number }>('/admin/ai/sync', { method: 'POST' }), onSuccess: (r) => toast(t('synced', r)), onSettled: reload });
  const remove = useMutation({ mutationFn: () => api('/admin/ai/key', { method: 'DELETE' }), onSettled: () => { setRemoving(false); return reload(); } });
  return (
    <Card title={t('provider')}>
      <div className="space-y-4">
        <div className="text-sm">
          <p>{provider.keySource === 'saved' ? t('keySaved', { hint: provider.keyHint! }) : t(provider.keySource ? 'keyEnv' : 'keyNone')}</p>
          {provider.lastSyncedAt && <p className="mt-1 text-muted">{t('lastSync', { when: format.ago(provider.lastSyncedAt) })}</p>}
          {provider.lastError && <p className="mt-1 text-bad [overflow-wrap:anywhere]">{t('lastError', { message: provider.lastError })}</p>}
        </div>
        {(sync.error ?? remove.error) && <ErrorNote error={sync.error ?? remove.error} />}
        {provider.keySource && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" busy={sync.isPending} onClick={() => sync.mutate()}>{t('sync')}</Button>
            {provider.keySource === 'saved' && <Button variant="danger" onClick={() => setRemoving(true)}>{t('removeKey')}</Button>}
          </div>
        )}
        {provider.encryptionReady ? (
          <form onSubmit={form.onSubmit} noValidate className="space-y-3 border-t pt-4">
            {form.mutation.error && <ErrorNote error={form.mutation.error} />}
            <Field label={t('apiKey')} type="password" autoComplete="off" placeholder="sk-or-v1-…" {...form.field('apiKey')} />
            <Button type="submit" busy={form.mutation.isPending}>{t('saveKey')}</Button>
          </form>
        ) : <EncryptionNote />}
      </div>
      <ConfirmDialog open={removing} onOpenChange={setRemoving} busy={remove.isPending} onConfirm={() => remove.mutate()} title={t('removeKeyTitle')} body={t('removeKeyBody')} action={t('removeKey')} />
    </Card>
  );
}
const EncryptionNote = () => { const t = useTranslations('errors'); return <p className="border-t pt-4 text-sm text-muted">{t('ENCRYPTION_NOT_CONFIGURED')}</p>; };

function Health({ health: h }: { health: AdminAiOverview['health'] }) {
  const t = useTranslations('admin');
  const format = useFormat();
  const rows = [
    ['requests', format.number(h.requests)], ['failed', format.number(h.failed)],
    ['firstWord', h.medianFirstTokenMs === null ? '–' : t('seconds', { n: format.number(Math.round(h.medianFirstTokenMs / 100) / 10) })],
    ['cost', `$${h.costUsd.toFixed(h.costUsd && h.costUsd < 0.1 ? 4 : 2)}`], ['charged', format.number(Math.round(h.creditsCharged * 10) / 10)],
  ] as const;
  return (
    <Card title={t('health')}>
      <dl className="space-y-3 text-sm">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-muted">{t(k)}</dt><dd className={cn('font-medium tabular-nums', k === 'failed' && h.failed > 0 && 'text-bad')}>{v}</dd></div>)}</dl>
    </Card>
  );
}

function Pricing({ settings }: { settings: AiSettingsInput }) {
  const t = useTranslations();
  const format = useFormat();
  const toast = useToast();
  const reload = useReload();
  const form = useApiForm<AiSettingsInput>({
    schema: aiSettingsInputSchema as never, defaultValues: settings, submit: (body) => api('/admin/ai/settings', { method: 'PUT', body }),
    onSuccess: () => { toast(t('common.saved')); reload(); },
  });
  const [perUsd, margin] = form.watch(['creditsPerUsd', 'marginPercent']).map(Number) as [number, number];
  const example = 0.01 * perUsd * (1 + margin / 100);
  return (
    <Card title={t('admin.pricing')}>
      <form onSubmit={form.onSubmit} noValidate className="space-y-4">
        {form.mutation.error && <ErrorNote error={form.mutation.error} />}
        <div className="grid gap-4 sm:grid-cols-3 [&>div]:flex [&>div]:flex-col [&>div]:justify-end">
          <Field label={t('admin.creditsPerUsd')} inputMode="numeric" {...form.field('creditsPerUsd')} />
          <Field label={t('admin.margin')} inputMode="decimal" {...form.field('marginPercent')} />
          <Field label={t('admin.maxOutput')} inputMode="numeric" {...form.field('maxOutputTokens')} />
        </div>
        {Number.isFinite(example) && <p className="text-sm text-muted">{t('admin.example', { credits: format.number(example) })}</p>}
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-fill" {...form.register('allowDataCollection')} />
          <span>{t('admin.dataCollection')}<span className="block text-muted">{t('admin.dataCollectionHint')}</span></span></label>
        <Button type="submit" busy={form.mutation.isPending}>{t('common.save')}</Button>
      </form>
    </Card>
  );
}

function SearchModel({ current }: { current: AdminAiOverview['embedding'] }) {
  const t = useTranslations();
  const toast = useToast();
  const reload = useReload();
  const { data, error } = useQuery({ queryKey: [...KEY, 'embedding-models'], queryFn: () => api<EmbeddingModelItem[]>('/admin/ai/embedding-models'), retry: false });
  const [model, setModel] = useState(current.model);
  const save = useMutation({ mutationFn: () => api('/admin/ai/embedding', { method: 'PUT', body: { model } }), onSuccess: async () => { toast(t('common.saved')); await reload(); } });
  const options = data?.some((m) => m.externalId === current.model) === false ? [{ externalId: current.model, name: current.model, usdPerMillion: current.usdPerMillion }, ...data] : (data ?? [{ externalId: current.model, name: current.model, usdPerMillion: current.usdPerMillion }]);
  return (
    <Card title={t('admin.searchModel')}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {(save.error ?? error) && <ErrorNote error={save.error ?? error} />}
        <SelectField label={t('admin.searchModelLabel')} hint={t('admin.searchModelHint')} value={model} onChange={(e) => setModel(e.target.value)}>
          {options.map((m) => <option key={m.externalId} value={m.externalId}>{m.name} (${Number(m.usdPerMillion.toFixed(4))})</option>)}
        </SelectField>
        <Button type="submit" busy={save.isPending} disabled={model === current.model}>{t('admin.searchModelSave')}</Button>
      </form>
    </Card>
  );
}

/** Turns speech into text for the personal assistant. */
function SpeechModel() {
  const t = useTranslations();
  const toast = useToast();
  const key = [...KEY, 'speech'], client = useQueryClient();
  const { data, error } = useQuery({ queryKey: key, queryFn: () => api<AdminSpeech>('/admin/ai/speech'), retry: false });
  const [model, setModel] = useState('');
  const save = useMutation({ mutationFn: () => api('/admin/ai/speech', { method: 'PUT', body: { model } }), onSuccess: async () => { toast(t('common.saved')); await client.invalidateQueries({ queryKey: key }); } });
  const now = model || data?.model || '';
  return (
    <Card title={t('admin.speechModel')}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {(save.error ?? error) && <ErrorNote error={save.error ?? error} />}
        <SelectField label={t('admin.speechModelLabel')} hint={t('admin.speechModelHint')} value={now} disabled={!data} onChange={(e) => setModel(e.target.value)}>
          {data && !data.models.some((m) => m.externalId === data.model) && <option value={data.model}>{data.model}</option>}
          {data?.models.map((m) => <option key={m.externalId} value={m.externalId}>{m.name}</option>)}
        </SelectField>
        <Button type="submit" busy={save.isPending} disabled={!data || now === data.model}>{t('common.save')}</Button>
      </form>
    </Card>
  );
}

function Models() {
  const t = useTranslations();
  const toast = useToast();
  const errorText = useErrorText();
  const reload = useReload();
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const q = useDeferredValue(query.trim());
  const [limit, setLimit] = useState(50);
  const params = new URLSearchParams({ ...(q && { q }), ...(!all && !q && { enabled: 'true' }) });
  const { data, error, refetch } = useQuery({ queryKey: [...KEY, 'models', params.toString()], queryFn: () => api<AdminModelItem[]>(`/admin/ai/models?${params}`), placeholderData: (d) => d });
  // What was just ticked, shown until the reloaded list agrees, so a box never flicks back.
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const change = useMutation({
    mutationFn: ({ id, body }: { id: string; body: object }) => api(`/admin/ai/models/${id}`, { method: 'PATCH', body }),
    onSettled: async (_r, _e, { id }) => { await reload(); setTicked(({ [id]: _done, ...rest }) => rest); },
    onError: (e) => toast(errorText(e), true),
  });
  const usd = (n: number) => `$${Number(n.toFixed(n < 0.1 ? 4 : 2))}`;
  return (
    <Card title={t('admin.models')}>
      <p className="-mt-2 mb-4 text-sm text-muted">{t('admin.modelsHint')}</p>
      <div className="flex flex-wrap gap-2">
        <input type="search" className={cn(controlStyles, 'min-w-0 flex-1 basis-52')} aria-label={t('chat.searchModels')} placeholder={t('chat.searchModels')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div role="group" className="flex rounded-lg border p-0.5">
          {[false, true].map((v) => <button key={String(v)} type="button" aria-pressed={all === v} onClick={() => setAll(v)} className={cn('rounded-md px-3 text-sm font-medium', all === v ? 'bg-raised' : 'text-muted')}>{t(v ? 'admin.all' : 'admin.onlyOn')}</button>)}
        </div>
      </div>
      {error && <div className="mt-4"><ErrorNote error={error} onRetry={() => void refetch()} /></div>}
      {!data && !error && <Skeleton className="mt-4 h-40" />}
      <ul className="mt-2 divide-y">
        {data?.slice(0, limit).map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-3 text-sm">
            <label className="flex min-w-0 flex-1 basis-60 items-start gap-3">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-fill" aria-label={t('admin.turnOn', { name: m.name })} checked={ticked[m.id] ?? m.isEnabled} onChange={(e) => { const isEnabled = e.target.checked; setTicked((all) => ({ ...all, [m.id]: isEnabled })); change.mutate({ id: m.id, body: { isEnabled } }); }} />
              <span className="min-w-0"><span className="block font-medium">{m.name}</span><span className="block text-muted [overflow-wrap:anywhere]">{m.removed ? <span className="text-bad">{t('admin.withdrawn')}</span> : m.externalId}</span></span>
            </label>
            <span className="tabular-nums text-muted">{t('admin.price', { input: usd(m.inputUsdPerMillion), output: usd(m.outputUsdPerMillion) })}</span>
            <span className="w-28 text-right">{m.isDefault ? <span className="font-medium text-accent">{t('admin.default')}</span> : m.isEnabled && !m.removed && <Button variant="ghost" size="sm" disabled={change.isPending} onClick={() => change.mutate({ id: m.id, body: { isDefault: true } })}>{t('admin.makeDefault')}</Button>}</span>
          </li>
        ))}
      </ul>
      {data && data.length > limit && <Button variant="secondary" className="mt-3" onClick={() => setLimit(limit + 100)}>{t('common.loadMore')}</Button>}
    </Card>
  );
}

function BalanceLow({ low }: { low: NonNullable<AdminAiOverview['balanceLow']> }) {
  const t = useTranslations('admin');
  const format = useFormat();
  return (
    <section role="alert" className="rounded-3xl bg-fill p-6 text-on-fill lg:col-span-3">
      <h2 className="text-lg font-bold">{t('balanceLow')}</h2>
      <p className="mt-1 max-w-prose text-sm">{t('balanceLowBody', { models: low.models.join(', '), when: format.ago(low.at) })}</p>
      <a href="https://openrouter.ai/credits" target="_blank" rel="noreferrer" className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-on-fill px-5 text-sm font-semibold text-fill focus-visible:outline-on-fill">{t('addCredit')}</a>
    </section>
  );
}

export function AiAdmin() {
  const t = useTranslations('admin');
  const { data, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => api<AdminAiOverview>('/admin/ai') });
  return (
    <>
      <PageTitle>{t('title')}</PageTitle>
      <p className="-mt-4 mb-6 text-muted">{t('scope')}</p>
      <AdminTabs />
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-60" />}
      {data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {data.balanceLow && <BalanceLow low={data.balanceLow} />}
          <div className="lg:col-span-2"><ProviderCard provider={data.provider} /></div>
          <Health health={data.health} />
          <div className="lg:col-span-3"><Pricing settings={data.settings} /></div>
          <div className="grid gap-4 lg:col-span-3 lg:grid-cols-2"><SearchModel key={data.embedding.model} current={data.embedding} /><SpeechModel /></div>
          <div className="lg:col-span-3"><Models /></div>
          <div className="lg:col-span-3"><MediaModels /></div>
        </div>
      )}
    </>
  );
}
