'use client';
import { connectionSchema, GOOGLE_SERVICES, type ConnectionItem, type ConnectionKind, type GoogleService } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { Bot, Check, CircleAlert, Database, Globe, HardDrive, Mail, MessageCircle, Send, Trash2, Workflow, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Card, CheckRow, ConfirmDialog, Dialog, ErrorNote, Field, PageTitle, SelectField, Skeleton, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { saidBy, useConnections, useReload } from '@/features/workflows/data';
import { api, ApiError } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';

const KINDS: { kind: ConnectionKind; icon: LucideIcon }[] = [{ kind: 'GOOGLE', icon: HardDrive }, { kind: 'TELEGRAM', icon: Send }, { kind: 'RESEND', icon: Mail }, { kind: 'N8N', icon: Workflow }, { kind: 'POSTGRES', icon: Database }, { kind: 'HTTP', icon: Globe }];
const EMPTY: Record<Exclude<ConnectionKind, 'GOOGLE'>, Record<string, unknown>> = {
  TELEGRAM: { token: '' }, RESEND: { apiKey: '', fromName: '', fromAddress: '' }, N8N: { url: '', apiKey: '' }, POSTGRES: { name: '', host: '', port: 5432, database: '', user: '', password: '', verify: true }, HTTP: { name: '', host: '', auth: 'bearer', user: '', header: '', secret: '' },
};
const LINKS: Partial<Record<ConnectionKind, string>> = { TELEGRAM: 'https://t.me/BotFather', RESEND: 'https://resend.com/api-keys' };

export function Integrations() {
  const t = useTranslations('int');
  const { can, me } = useWorkspace();
  const { data, error, refetch } = useConnections();
  const [adding, setAdding] = useState<ConnectionKind | null>(null);
  useReturn();
  if (!can('integrations.manage')) return <><PageTitle>{t('title')}</PageTitle><p className="text-muted">{t('managersOnly')}</p></>;
  return (
    <>
      <PageTitle>{t('title')}</PageTitle>
      <p className="-mt-4 mb-8 max-w-prose text-muted">{t('intro')}</p>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-80 rounded-3xl" />}
      {data && !data.encryptionReady && <p role="alert" className="mb-6 rounded-2xl border border-bad/40 bg-bad/10 p-4 text-sm">{t('noEncryption')}</p>}
      {data && (
        <div className="grid gap-4 md:grid-cols-2">
          {KINDS.map(({ kind, icon }) => (
            <Service key={kind} icon={icon} title={t(`kinds.${kind}.name`)} body={t(`kinds.${kind}.body`)}
              action={kind === 'GOOGLE' && !data.googleReady ? (me.user.platformRole === 'ADMIN' ? <Button asChild size="sm" variant="secondary"><Link href="/admin/google">{t('googleSetup')}</Link></Button> : <p className="text-sm text-muted">{t('googleOff')}</p>) : <Button size="sm" variant="secondary" disabled={!data.encryptionReady} onClick={() => setAdding(kind)}>{t(data.connections.some((c) => c.kind === kind) ? 'another' : 'connect')}<span className="sr-only">{t(`kinds.${kind}.name`)}</span></Button>}>
              {data.connections.filter((c) => c.kind === kind).map((c) => <Connection key={c.id} c={c} onAgain={() => setAdding(kind)} />)}
            </Service>
          ))}
          <Service icon={MessageCircle} title="WhatsApp" body={t('whatsapp', { n: data.whatsapp })} action={<Button asChild size="sm" variant="secondary"><Link href="/whatsapp/setup">{t('openWhatsapp')}</Link></Button>} />
          <Service icon={Bot} title={t('ai')} body={t('aiBody')} action={me.user.platformRole === 'ADMIN' && <Button asChild size="sm" variant="secondary"><Link href="/admin/ai">{t('openAi')}</Link></Button>} />
        </div>
      )}
      <Dialog open={!!adding} onOpenChange={(o) => { if (!o) setAdding(null); }} title={adding ? t(`kinds.${adding}.name`) : ''}>{adding === 'GOOGLE' ? <GoogleForm /> : adding && <KeyForm kind={adding} onDone={() => setAdding(null)} />}</Dialog>
    </>
  );
}

function Service({ icon: Icon, title, body, action, children }: { icon: LucideIcon; title: string; body: string; action: ReactNode; children?: ReactNode }) {
  return <Card className="flex flex-col gap-4 p-5 sm:p-5"><div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-raised"><Icon className="size-5" /></span><div className="min-w-0"><h2 className="font-semibold">{title}</h2><p className="text-sm text-muted">{body}</p></div></div>{children}<div className="mt-auto">{action}</div></Card>;
}

function Connection({ c, onAgain }: { c: ConnectionItem; onAgain: () => void }) {
  const t = useTranslations('int');
  const format = useFormat(), toast = useToast(), errorText = useErrorText(), reload = useReload();
  const { org } = useWorkspace();
  const [removing, setRemoving] = useState(false);
  const act = useMutation({
    mutationFn: (what: 'test' | 'remove') => api(`/integrations/${c.id}${what === 'test' ? '/test' : ''}`, { method: what === 'test' ? 'POST' : 'DELETE', org: org.id }),
    onSuccess: (_r, what) => { setRemoving(false); if (what === 'test') toast(t('works')); }, onError: (e) => toast([errorText(e), saidBy(e)].filter(Boolean).join(' '), true), onSettled: () => reload('/integrations'),
  });
  const bad = c.status === 'ERROR';
  return (
    <div className="space-y-2 rounded-2xl bg-raised p-3 text-sm">
      <div className="flex items-start gap-2">{bad ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-bad" /> : <Check className="mt-0.5 size-4 shrink-0 text-good" />}
        <div className="min-w-0 flex-1"><p className="font-medium [overflow-wrap:anywhere]">{c.account || c.name}</p>{c.account && c.name !== c.account && c.kind !== 'GOOGLE' && <p className="text-muted [overflow-wrap:anywhere]">{c.name}</p>}
          {bad && <p className="text-bad">{errorText(new ApiError((c.errorCode ?? 'INTERNAL') as 'INTERNAL'))}</p>}
          {c.services.length > 0 && <p className="text-muted">{t('mayUse', { x: c.services.map((s) => t(`services.${s}`)).join(', ') })}</p>}
          <p className="text-muted">{c.lastUsedAt ? t('lastUsed', { x: format.ago(c.lastUsedAt) }) : t('neverUsed')}</p>
          {c.usedBy.length > 0 && <p className="text-muted [overflow-wrap:anywhere]">{t('usedBy', { x: c.usedBy.join(', ') })}</p>}</div></div>
      <div className="flex flex-wrap gap-2">
        {c.kind === 'GOOGLE' && bad && <Button size="sm" onClick={onAgain}>{t('signInAgain')}</Button>}
        {c.kind !== 'HTTP' && c.kind !== 'RESEND' && <Button size="sm" variant="secondary" className="bg-line" busy={act.isPending && act.variables === 'test'} onClick={() => act.mutate('test')}>{t('test')}</Button>}
        <Button size="sm" variant="ghost" onClick={() => setRemoving(true)}><Trash2 />{t('disconnect')}</Button>
      </div>
      <ConfirmDialog open={removing} onOpenChange={setRemoving} busy={act.isPending} onConfirm={() => act.mutate('remove')} title={t('disconnectTitle', { x: c.account || c.name })} body={c.usedBy.length ? t('disconnectUsed', { x: c.usedBy.join(', ') }) : t('disconnectBody')} action={t('disconnect')} />
    </div>
  );
}

const link = (href: string) => (chunks: ReactNode) => <a href={href} target="_blank" rel="noreferrer" className="font-medium text-accent underline underline-offset-4">{chunks}</a>;

function KeyForm({ kind, onDone }: { kind: Exclude<ConnectionKind, 'GOOGLE'>; onDone: () => void }) {
  const t = useTranslations('int');
  const toast = useToast(), reload = useReload();
  const { org, me } = useWorkspace();
  const form = useApiForm<Record<string, unknown>>({
    schema: connectionSchema as never, defaultValues: { kind, ...EMPTY[kind] }, submit: (body) => api('/integrations', { method: 'POST', org: org.id, body }), onSuccess: async () => { toast(t('connected')); await reload('/integrations'); onDone(); },
  });
  const text = (k: string, o: { type?: string; placeholder?: string } = {}) => <Field label={t(`f.${k}` as 'f.token')} autoComplete="off" {...o} {...form.field(k)} />;
  const auth = form.watch('auth'), said = saidBy(form.mutation.error);
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      <ol className="list-decimal space-y-2 pl-5 text-sm marker:text-muted">{(t.raw(`kinds.${kind}.steps`) as string[]).map((_, i) => <li key={i}>{t.rich(`kinds.${kind}.steps.${i}` as 'kinds.HTTP.name', { a: link(LINKS[kind] ?? '#'), email: me.user.email, b: (c) => <strong>{c}</strong> })}</li>)}</ol>
      {form.mutation.error && <div className="space-y-1.5"><ErrorNote error={form.mutation.error} />{said && <p className="text-sm text-muted [overflow-wrap:anywhere]">{t('said', { x: said })}</p>}</div>}
      {kind === 'TELEGRAM' && text('token', { type: 'password', placeholder: '123456789:AA…' })}
      {kind === 'RESEND' && <>{text('apiKey', { type: 'password', placeholder: 're_…' })}{text('fromName')}{text('fromAddress', { type: 'email', placeholder: 'hello@example.lk' })}</>}
      {kind === 'N8N' && <>{text('url', { placeholder: 'https://n8n.example.lk' })}{text('apiKey', { type: 'password' })}</>}
      {kind === 'POSTGRES' && <>{text('name')}<div className="grid grid-cols-[1fr_6rem] gap-3">{text('host', { placeholder: 'db.example.lk' })}{text('port', { type: 'number' })}</div>{text('database')}{text('user')}{text('password', { type: 'password' })}<CheckRow className="-mx-3" title={t('f.verify')} body={t('verifyHint')} {...form.register('verify')} /></>}
      {kind === 'HTTP' && <>{text('name')}{text('host', { placeholder: 'api.example.lk' })}
        <SelectField label={t('f.auth')} {...form.register('auth')}>{(['bearer', 'basic', 'header'] as const).map((a) => <option key={a} value={a}>{t(`auth.${a}`)}</option>)}</SelectField>
        {auth === 'basic' && text('user')}{auth === 'header' && text('header', { placeholder: 'X-Api-Key' })}{text('secret', { type: 'password' })}</>}
      <Button type="submit" busy={form.mutation.isPending}>{t('connect')}</Button>
      <p className="text-sm text-muted">{t('keysHint')}</p>
    </form>
  );
}

function GoogleForm() {
  const t = useTranslations('int');
  const { org } = useWorkspace();
  const [services, setServices] = useState<GoogleService[]>(['sheets', 'drive', 'gmail']);
  const start = useMutation({ mutationFn: () => api<{ url: string }>('/integrations/google/start', { method: 'POST', org: org.id, body: { services } }), onSuccess: ({ url }) => { location.assign(url); } });
  return (
    <div className="space-y-4">
      <p className="text-sm">{t('googleAsk')}</p>
      <div>{(Object.keys(GOOGLE_SERVICES) as GoogleService[]).map((s) => <CheckRow key={s} className="-mx-3" title={t(`services.${s}`)} body={t(`serviceBody.${s}`)} checked={services.includes(s)} onChange={(e) => setServices((all) => (e.target.checked ? [...all, s] : all.filter((x) => x !== s)))} />)}</div>
      {start.error && <ErrorNote error={start.error} />}
      <Button busy={start.isPending || start.isSuccess} disabled={!services.length} onClick={() => start.mutate()}>{t('googleGo')}</Button>
    </div>
  );
}

/** Says what happened at Google when the browser comes back, once. */
function useReturn() {
  const t = useTranslations('int');
  const toast = useToast(), errorText = useErrorText(), params = useSearchParams(), told = useRef(false);
  useEffect(() => {
    const problem = params.get('problem');
    if (told.current || !(problem || params.get('connected') || params.get('cancelled'))) return;
    told.current = true;
    if (problem) toast(errorText(new ApiError(problem as 'INTERNAL')), true); else toast(t(params.get('connected') ? 'connected' : 'cancelled'));
    history.replaceState(null, '', '/integrations');
  }, [params, toast, errorText, t]);
}
