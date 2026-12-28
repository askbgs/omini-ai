'use client';
import { waConnectSchema, waNumberSchema, waRegisterSchema, type AgentItem, type WaConnectionItem, type WaNumberItem, type WaSettings } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Card, CheckRow, Dialog, ErrorNote, Field, SelectField, Skeleton, TextArea, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';
import { useWaReload } from './data';
import { MetaErrorNote, WaFrame } from './frame';

export function Setup() {
  const t = useTranslations('wa');
  return <WaFrame setup title={t('tabs.setup')}><Connections /></WaFrame>;
}

function Connections() {
  const t = useTranslations('wa');
  const { data, error, refetch } = useOrgQuery<WaConnectionItem[]>('/whatsapp/connections');
  const [adding, setAdding] = useState(false);
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-80 rounded-3xl" />;
  if (!data.length) return <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-2"><Guide /><Card title={t('connectTitle')}><ConnectForm /></Card></div>;
  return (
    <div className="space-y-6">
      {data.map((c) => <Connection key={c.id} c={c} />)}
      <Button variant="secondary" onClick={() => setAdding(true)}>{t('addAccount')}</Button>
      <Dialog open={adding} onOpenChange={setAdding} title={t('addAccount')} wide><div className="grid grid-cols-1 gap-8 md:grid-cols-2"><Guide /><ConnectForm onDone={() => setAdding(false)} /></div></Dialog>
    </div>
  );
}

const Out = ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href} target="_blank" rel="noreferrer" className="font-medium text-accent underline underline-offset-4">{children}</a>;

/** What to click at Meta, in the order Meta asks for it. */
function Guide() {
  const t = useTranslations('wa.guide');
  const rich = { b: (c: React.ReactNode) => <strong>{c}</strong>, apps: (c: React.ReactNode) => <Out href="https://developers.facebook.com/apps">{c}</Out>, users: (c: React.ReactNode) => <Out href="https://business.facebook.com/settings/system-users">{c}</Out> };
  return (
    <section>
      <h2 className="text-xl font-bold tracking-tight">{t('title')}</h2>
      <p className="mt-2 text-muted">{t('intro')}</p>
      <ol className="mt-5 space-y-4">{(['app', 'number', 'secret', 'token', 'publish'] as const).map((k, i) => <li key={k} className="flex gap-3.5"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-raised text-sm font-bold tabular-nums">{i + 1}</span><p className="min-w-0 text-sm leading-relaxed">{t.rich(k, rich)}</p></li>)}</ol>
      <p className="mt-5 text-sm text-muted">{t('cost')}</p>
      <p className="mt-2 text-sm text-muted">{t('policy')}</p>
    </section>
  );
}

function ConnectForm({ onDone }: { onDone?: () => void }) {
  const t = useTranslations('wa');
  const toast = useToast();
  const { org } = useWorkspace();
  const reload = useWaReload();
  const form = useApiForm<{ accessToken: string; appSecret: string; wabaId: string; replace: boolean }>({
    schema: waConnectSchema as never, defaultValues: { accessToken: '', appSecret: '', wabaId: '', replace: false },
    submit: (body) => api('/whatsapp/connections', { method: 'POST', body, org: org.id }), onSuccess: async () => { toast(t('connected')); await reload(); onDone?.(); },
  });
  const error = form.mutation.error instanceof ApiError ? form.mutation.error : null;
  const details = Array.isArray(error?.details) ? (error.details as { field: string; message: string }[]) : [];
  const accounts = error?.code === 'WA_ACCOUNT_UNKNOWN' ? details.map((d) => d.message) : [];
  const taken = error?.code === 'WA_WEBHOOK_TAKEN';
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      <Field label={t('appSecret')} type="password" autoComplete="off" {...form.field('appSecret')} />
      <Field label={t('accessToken')} type="password" autoComplete="off" placeholder="EAAG…" {...form.field('accessToken')} />
      {(error?.code === 'WA_ACCOUNT_UNKNOWN' || form.watch('wabaId')) && <><Field label={t('wabaId')} hint={t('wabaIdHint')} inputMode="numeric" autoComplete="off" list="wa-accounts" {...form.field('wabaId')} /><datalist id="wa-accounts">{accounts.map((a) => <option key={a} value={a} />)}</datalist></>}
      {taken ? (
        <div role="alert" className="space-y-3 rounded-2xl border border-accent/50 p-4 text-sm"><p>{t('webhookTaken', { host: details[0]?.message ?? '' })}</p>
          <Button variant="secondary" size="sm" busy={form.mutation.isPending} onClick={() => { form.setValue('replace', true); void form.onSubmit(); }}>{t('replaceWebhook')}</Button></div>
      ) : form.mutation.error && <MetaErrorNote error={form.mutation.error} />}
      <p className="text-sm text-muted">{t('keysNote')}</p>
      <Button type="submit" busy={form.mutation.isPending}>{t('connect')}</Button>
    </form>
  );
}

function Connection({ c }: { c: WaConnectionItem }) {
  const t = useTranslations('wa');
  const format = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const { org } = useWorkspace();
  const reload = useWaReload();
  const [renewing, setRenewing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [history, setHistory] = useState(false);
  const refresh = useMutation({ mutationFn: () => api(`/whatsapp/connections/${c.id}/refresh`, { method: 'POST', org: org.id }), onSuccess: () => toast(t('refreshed')), onSettled: reload });
  const leave = useMutation({ mutationFn: () => api(`/whatsapp/connections/${c.id}${history ? '?history=delete' : ''}`, { method: 'DELETE', org: org.id }), onSuccess: async () => { setLeaving(false); await reload(); }, onError: (e) => toast(errorText(e), true) });
  return (
    <Card title={c.name} action={<span className={cn('text-sm font-semibold', c.status === 'CONNECTED' ? 'text-good' : 'text-bad')}>{t(`connection.${c.status}`)}</span>}>
      <div className="space-y-3 text-sm">
        {c.status === 'ERROR' && <p role="alert" className="rounded-xl border border-bad/40 bg-bad/10 p-3">{t('tokenDead')}{c.lastError && ` ${t('metaSays', { words: c.lastError })}`}</p>}
        {c.tokenExpiresAt && <p role="alert" className="rounded-xl border border-accent/50 p-3">{t('tokenTemporary', { when: format.date(c.tokenExpiresAt) })}</p>}
        <p className="text-muted">{c.lastWebhookAt ? t('lastWebhook', { when: format.ago(c.lastWebhookAt) }) : t('noWebhookYet')}</p>
        {refresh.error && <MetaErrorNote error={refresh.error} />}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" className="min-h-10" busy={refresh.isPending} onClick={() => refresh.mutate()}>{t('refresh')}</Button>
          <Button variant="secondary" size="sm" className="min-h-10" onClick={() => setRenewing(true)}>{t('newKeys')}</Button>
          <Button variant="danger" size="sm" className="min-h-10" onClick={() => setLeaving(true)}>{t('disconnect')}</Button>
        </div>
        <details><summary className="cursor-pointer text-muted hover:text-ink">{t('technical')}</summary>
          <dl className="mt-3 space-y-2">{([[t('wabaId'), c.wabaId], [t('webhookUrl'), c.webhookUrl], [t('verifyToken'), c.verifyToken ?? '']] as const).map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-mono text-xs [overflow-wrap:anywhere]">{v}</dd></div>)}</dl><p className="mt-3 text-muted">{t('technicalHint')}</p></details>
      </div>
      {c.numbers.map((n) => <NumberSettings key={`${n.id}${n.agentId}`} n={n} />)}
      <Dialog open={renewing} onOpenChange={setRenewing} title={t('newKeys')}><ConnectForm onDone={() => setRenewing(false)} /></Dialog>
      <Dialog open={leaving} onOpenChange={setLeaving} title={t('disconnectTitle', { name: c.name })}>
        <div className="space-y-4"><p className="text-sm text-muted">{t('disconnectBody')}</p><CheckRow className="-mx-3" title={t('deleteHistory')} body={t('deleteHistoryHint')} checked={history} onChange={(e) => setHistory(e.target.checked)} />
          <Button variant="danger" busy={leave.isPending} onClick={() => leave.mutate()}>{t(history ? 'disconnectAndDelete' : 'disconnect')}</Button></div>
      </Dialog>
    </Card>
  );
}

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

function NumberSettings({ n }: { n: WaNumberItem }) {
  const t = useTranslations('wa');
  const format = useFormat();
  const toast = useToast();
  const { org } = useWorkspace();
  const reload = useWaReload();
  const { data: agents } = useOrgQuery<AgentItem[]>('/agents');
  const shared = agents?.filter((a) => a.visibility === 'WORKSPACE') ?? [];
  const form = useApiForm<{ agentId: string | null; settings: WaSettings }>({
    schema: waNumberSchema as never, defaultValues: { agentId: n.agentId, settings: n.settings }, submit: (body) => api(`/whatsapp/numbers/${n.id}`, { method: 'PATCH', body, org: org.id }), onSuccess: async () => { toast(t('saved')); await reload(); },
  });
  const agentId = form.watch('agentId'), useHours = form.watch('settings.useHours'), hours = form.watch('settings.hours');
  const time = (i: number, key: 'open' | 'close') => <input type="time" aria-label={`${t(`days.${DAYS[i]!}`)}, ${t(key === 'open' ? 'opens' : 'closes')}`} className="min-h-10 rounded-lg border bg-bg px-2 text-sm" {...form.register(`settings.hours.${i}.${key}` as 'settings.away')} />;
  return (
    <section className="mt-6 border-t pt-6">
      <div className="mb-4"><h3 className="font-bold">{n.name}</h3><p className="text-sm text-muted">{[n.displayNumber, n.quality && t.has(`qualities.${n.quality}` as 'qualities.GREEN') && t(`qualities.${n.quality}` as 'qualities.GREEN')].filter(Boolean).join(', ')}</p></div>
      {!n.isRegistered && <Activate n={n} />}
      <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-5">
        {form.mutation.error && <ErrorNote error={form.mutation.error} />}
        <SelectField label={t('whoAnswers')} hint={t(shared.length ? 'whoAnswersHint' : 'noSharedAgents')} value={agentId ?? ''} onChange={(e) => form.setValue('agentId', e.target.value || null, { shouldDirty: true })}>
          <option value="">{t('onlyPeople')}</option>{shared.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </SelectField>
        {!shared.length && <Button asChild variant="secondary" size="sm"><Link href="/agents/new?template=support">{t('makeAgent')}</Link></Button>}
        {agentId && <div className="grid gap-4 sm:grid-cols-2"><SelectField label={t('aiWhen')} {...form.register('settings.aiWhen')}>{(['ALWAYS', 'OPEN', 'CLOSED'] as const).map((v) => <option key={v} value={v}>{t(`aiWhens.${v}`)}</option>)}</SelectField>
          <Field label={t('dailyCredits')} hint={t('usedToday', { n: format.number(Math.round(n.creditsToday * 10) / 10) })} inputMode="numeric" {...form.field('settings.dailyCredits')} /></div>}
        <CheckRow className="-mx-3" title={t('useHours')} body={t('useHoursHint')} {...form.register('settings.useHours')} />
        {useHours && (
          <fieldset className="space-y-2"><legend className="sr-only">{t('useHours')}</legend>
            {DAYS.map((d, i) => (
              <div key={d} className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
                <label className="flex w-36 items-center gap-2.5 text-sm"><input type="checkbox" className="size-4 accent-fill" checked={!!hours[i]} onChange={(e) => form.setValue(`settings.hours.${i}` as 'settings.hours.0', e.target.checked ? { open: '09:00', close: '17:00' } : null, { shouldDirty: true })} />{t(`days.${d}`)}</label>
                {hours[i] ? <span className="flex items-center gap-2">{time(i, 'open')}<span aria-hidden>–</span>{time(i, 'close')}</span> : <span className="text-sm text-muted">{t('closedDay')}</span>}
                {form.formState.errors.settings?.hours?.[i] && <span className="text-sm text-bad">{t('hoursWrong')}</span>}
              </div>
            ))}
            <Field label={t('timezone')} className="max-w-xs pt-2" {...form.field('settings.timezone')} />
          </fieldset>
        )}
        <TextArea label={t('welcome')} hint={t('welcomeHint')} rows={2} {...form.field('settings.welcome')} />
        {useHours && <TextArea label={t('away')} hint={t('awayHint')} rows={2} {...form.field('settings.away')} />}
        {agentId && <TextArea label={t('handover')} hint={t('handoverHint')} rows={2} {...form.field('settings.handover')} />}
        <Button type="submit" busy={form.mutation.isPending}>{t('save')}</Button>
      </form>
    </section>
  );
}

function Activate({ n }: { n: WaNumberItem }) {
  const t = useTranslations('wa');
  const { org } = useWorkspace();
  const reload = useWaReload();
  const form = useApiForm<{ pin: string }>({ schema: waRegisterSchema as never, defaultValues: { pin: '' }, submit: (body) => api(`/whatsapp/numbers/${n.id}/register`, { method: 'POST', body, org: org.id }), onSuccess: async () => { await reload(); } });
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="mb-6 space-y-3 rounded-2xl border border-accent/50 p-4">
      <p className="text-sm"><strong>{t('notActive')}</strong> {t('notActiveBody')}</p>
      {form.mutation.error && <MetaErrorNote error={form.mutation.error} />}
      <Field label={t('pin')} inputMode="numeric" autoComplete="off" maxLength={6} className="max-w-40" {...form.field('pin')} />
      <Button type="submit" size="sm" className="min-h-10" busy={form.mutation.isPending}>{t('activate')}</Button>
    </form>
  );
}
