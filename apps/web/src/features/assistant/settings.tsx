'use client';
import { assistantSettingsSchema, calendarLinkSchema, LOCALES, type AccountPurpose, type AssistantOverview, type ChatModel, type KnowledgeBaseItem, type PersonalAccountItem, type PersonalAccounts } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Check, CircleAlert, FileText, Link2, Mail, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button, Card, CheckRow, ConfirmDialog, Dialog, ErrorNote, Field, SelectField, Skeleton, TextArea, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';
import { AssistantFrame, useAssistant } from './frame';

const ACCOUNTS = '/assistant/accounts';
const LANGUAGE_NAMES = { en: 'English', ta: 'தமிழ்', si: 'සිංහල' };

export function AssistantSettings() {
  const t = useTranslations('asst');
  const { can } = useWorkspace();
  const { data, error, refetch } = useAssistant();
  const accounts = useOrgQuery<PersonalAccounts>(ACCOUNTS, { enabled: can('assistant.use') });
  useReturn();
  return (
    <AssistantFrame title={t('tabs.settings')}>
      {(error ?? accounts.error) && <ErrorNote error={error ?? accounts.error} onRetry={() => void refetch()} />}
      {(!data || !accounts.data) && !error && !accounts.error && <Skeleton className="h-96 rounded-3xl" />}
      {data && accounts.data && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <Accounts purpose="CALENDAR" data={accounts.data} /><Accounts purpose="EMAIL" data={accounts.data} /><Documents id={data.documentsBaseId} />
          </div>
          <Behaviour view={data} />
        </div>
      )}
    </AssistantFrame>
  );
}

/** What Google or Microsoft sent back, said once. */
function useReturn() {
  const t = useTranslations('asst'), errors = useTranslations('errors');
  const params = useSearchParams(), router = useRouter(), toast = useToast();
  const told = useRef(false);
  useEffect(() => {
    const problem = params.get('problem'), connected = params.get('connected'), cancelled = params.has('cancelled');
    if (told.current || !(problem || connected || cancelled)) return;
    told.current = true;
    if (problem) toast(errors.has(problem as 'INTERNAL') ? errors(problem as 'INTERNAL') : errors('INTERNAL'), true); else toast(t(cancelled ? 'cancelled' : 'connected'));
    router.replace('/assistant/settings');
  }, [params, router, toast, t, errors]);
}

function Accounts({ purpose, data }: { purpose: AccountPurpose; data: PersonalAccounts }) {
  const t = useTranslations('asst'), errors = useTranslations('errors');
  const { org, me } = useWorkspace();
  const toast = useToast(), errorText = useErrorText();
  const [linking, setLinking] = useState(false);
  const start = useMutation({ mutationFn: (kind: 'GOOGLE' | 'MICROSOFT') => api<{ url: string }>(`${ACCOUNTS}/start`, { method: 'POST', org: org.id, body: { kind, purpose } }), onSuccess: ({ url }) => { location.assign(url); }, onError: (e) => toast(errorText(e), true) });
  const mine = data.accounts.filter((a) => a.purpose === purpose), Icon = purpose === 'CALENDAR' ? CalendarDays : Mail, admin = me.user.platformRole === 'ADMIN';
  const offers = [['GOOGLE', purpose === 'CALENDAR' ? 'Google Calendar' : 'Gmail', data.googleReady, '/admin/google'], ['MICROSOFT', 'Outlook', data.microsoftReady, '/admin/microsoft']] as const, off = offers.filter(([, , ready]) => !ready);
  return (
    <Card title={t(purpose === 'CALENDAR' ? 'calendars' : 'mailboxes')} action={<Icon className="size-5 text-muted" />}>
      <p className="-mt-2 mb-4 text-sm text-muted">{t(purpose === 'CALENDAR' ? 'calendarsBody' : 'mailboxesBody')}</p>
      {mine.length > 0 && <ul className="mb-4 space-y-2">{mine.map((a) => <Account key={a.id} a={a} />)}</ul>}
      {!data.encryptionReady ? <p className="text-sm text-bad">{errors('ENCRYPTION_NOT_CONFIGURED')}</p> : (
        <div className="flex flex-wrap gap-2">
          {offers.filter(([, , ready]) => ready).map(([kind, name]) => <Button key={kind} size="sm" variant="secondary" busy={start.isPending && start.variables === kind} onClick={() => start.mutate(kind)}>{t('connect', { name })}</Button>)}
          {purpose === 'CALENDAR' && <Button size="sm" variant="secondary" onClick={() => setLinking(true)}><Link2 />{t('addLink')}</Button>}
        </div>
      )}
      {off.length > 0 && <p className="mt-4 text-sm text-muted">{t('notReady', { x: off.map(([, name]) => name).join(', ') })} {admin && off.map(([kind, , , href]) => <Link key={kind} href={href} className="mr-3 font-medium text-accent underline underline-offset-4">{t('setUp', { x: kind === 'GOOGLE' ? 'Google' : 'Microsoft' })}</Link>)}</p>}
      <Dialog open={linking} onOpenChange={setLinking} title={t('addLink')}><LinkForm onDone={() => setLinking(false)} /></Dialog>
    </Card>
  );
}

function Account({ a }: { a: PersonalAccountItem }) {
  const t = useTranslations('asst'), common = useTranslations('int');
  const { org } = useWorkspace();
  const client = useQueryClient(), toast = useToast(), errorText = useErrorText();
  const [removing, setRemoving] = useState(false);
  const remove = useMutation({ mutationFn: () => api(`${ACCOUNTS}/${a.id}`, { method: 'DELETE', org: org.id }), onError: (e) => toast(errorText(e), true), onSettled: () => { setRemoving(false); return client.invalidateQueries({ queryKey: ['org', org.id], predicate: (q) => /^\/assistant\/(accounts|events)/.test(String(q.queryKey[2])) }); } });
  const name = a.kind === 'ICS' ? a.name : a.account;
  return (
    <li className="flex items-start gap-2 rounded-2xl bg-raised p-3 text-sm">
      {a.errorCode ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-bad" /> : <Check className="mt-0.5 size-4 shrink-0 text-good" />}
      <div className="min-w-0 flex-1"><p className="font-medium [overflow-wrap:anywhere]">{name}</p><p className="text-muted">{a.kind === 'ICS' ? t('readOnly', { host: a.account }) : a.name}</p>{a.errorCode && <p className="text-bad">{errorText(new ApiError(a.errorCode))}</p>}</div>
      <Button size="icon" variant="ghost" aria-label={common('disconnectTitle', { x: name })} onClick={() => setRemoving(true)}><Trash2 /></Button>
      <ConfirmDialog open={removing} onOpenChange={setRemoving} busy={remove.isPending} onConfirm={() => remove.mutate()} title={common('disconnectTitle', { x: name })} body={t('disconnectBody')} action={common('disconnect')} />
    </li>
  );
}

function LinkForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations('asst');
  const { org } = useWorkspace();
  const client = useQueryClient();
  const form = useApiForm<{ name: string; url: string }>({ schema: calendarLinkSchema as never, defaultValues: { name: '', url: '' }, submit: (body) => api(`${ACCOUNTS}/link`, { method: 'POST', org: org.id, body }), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['org', org.id], predicate: (q) => /^\/assistant\/(accounts|events)/.test(String(q.queryKey[2])) }); onDone(); } });
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      <p className="text-sm text-muted">{t('linkBody')}</p>
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <Field label={t('linkName')} placeholder={t('linkNameExample')} {...form.field('name')} />
      <Field label={t('linkUrl')} type="url" autoComplete="off" placeholder="https://….ics" hint={t('linkHint')} {...form.field('url')} />
      <Button type="submit" busy={form.mutation.isPending}>{t('addLink')}</Button>
    </form>
  );
}

function Documents({ id }: { id: string | null }) {
  const t = useTranslations('asst');
  const { org } = useWorkspace();
  const router = useRouter();
  const open = useMutation({ mutationFn: async () => id ?? (await api<{ id: string }>('/assistant/documents', { method: 'POST', org: org.id })).id, onSuccess: (base) => router.push(`/knowledge/${base}`) });
  return (
    <Card title={t('documents')} action={<FileText className="size-5 text-muted" />}>
      <p className="-mt-2 mb-4 text-sm text-muted">{t('documentsBody')}</p>
      {open.error && <ErrorNote error={open.error} />}
      <Button size="sm" variant="secondary" busy={open.isPending} onClick={() => open.mutate()}>{t('openDocuments')}</Button>
    </Card>
  );
}

function Behaviour({ view }: { view: AssistantOverview }) {
  const t = useTranslations('asst'), agents = useTranslations('agents'), common = useTranslations('common'), errors = useTranslations('errors');
  const { org } = useWorkspace();
  const toast = useToast(), client = useQueryClient();
  const models = useOrgQuery<ChatModel[]>('/ai/models'), bases = useOrgQuery<KnowledgeBaseItem[]>('/knowledge-bases');
  type Values = Omit<AssistantOverview['settings'], 'modelId'> & { modelId: string };
  const form = useApiForm<Values>({
    schema: assistantSettingsSchema.omit({ modelId: true }).loose() as never, defaultValues: { ...view.settings, modelId: view.settings.modelId ?? '' },
    submit: (v) => api('/assistant', { method: 'PATCH', org: org.id, body: { ...v, modelId: v.modelId || null } }), onSuccess: async () => { toast(common('saved')); await client.invalidateQueries({ queryKey: ['org', org.id], predicate: (q) => String(q.queryKey[2]).startsWith('/assistant') }); },
  });
  const zones = Intl.supportedValuesOf('timeZone'), device = Intl.DateTimeFormat().resolvedOptions().timeZone, zone = form.watch('timezone'), chosen = form.watch('knowledgeBaseIds'), shared = bases.data?.filter((b) => b.id !== view.documentsBaseId) ?? [];
  return (
    <Card title={t('behaviour')}>
      <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-5">
        {form.mutation.error && <ErrorNote error={form.mutation.error} />}
        <TextArea label={t('about')} hint={t('aboutHint')} className="min-h-28" {...form.field('about')} />
        <div className="space-y-1.5">
          <SelectField label={t('timezone')} {...form.register('timezone')}>{[...new Set([view.settings.timezone, device, ...zones])].map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}</SelectField>
          {device !== zone && <Button size="sm" variant="ghost" className="-ml-3" onClick={() => form.setValue('timezone', device, { shouldDirty: true })}>{t('useDevice', { zone: device.replaceAll('_', ' ') })}</Button>}
        </div>
        <SelectField label={agents('language')} {...form.register('language')}><option value="auto">{agents('languageAuto')}</option>{LOCALES.map((l) => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}</SelectField>
        <div className="space-y-1.5">
          <SelectField label={t('model')} {...form.register('modelId')}><option value="">{t('modelDefault')}</option>{models.data?.filter((m) => m.tools).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</SelectField>
          {view.modelProblem && <p className="text-sm text-bad">{errors(view.modelProblem)}</p>}
        </div>
        <Field label={t('maxCredits')} type="number" min={1} max={1000} hint={t('maxCreditsHint')} {...form.field('maxCredits')} />
        <div className="-mx-3">
          <CheckRow title={t('web')} body={t('webHint')} {...form.register('web')} />
          {view.emailEnabled && <CheckRow title={t('remindByEmail')} body={t('remindByEmailHint')} {...form.register('remindByEmail')} />}
        </div>
        {shared.length > 0 && <fieldset><legend className="mb-1 text-sm font-medium">{t('knowledge')}</legend><div className="-mx-3 max-h-56 overflow-y-auto">{shared.map((b) => <CheckRow key={b.id} title={b.name} body={b.description} checked={chosen.includes(b.id)} onChange={(e) => form.setValue('knowledgeBaseIds', e.target.checked ? [...chosen, b.id] : chosen.filter((x) => x !== b.id))} />)}</div></fieldset>}
        <Button type="submit" busy={form.mutation.isPending}>{common('save')}</Button>
      </form>
    </Card>
  );
}
