'use client';
import { twoStepConfirmSchema, twoStepEnableSchema, twoStepSetupSchema, type TwoStepState } from '@omniai/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { renderSVG } from 'uqr';
import { Button, Card, Dialog, ErrorNote, Field, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { PasswordField } from '@/features/auth/forms';
import { useWorkspace } from '@/features/shell/workspace';
import { SetPassword } from './set-password';
import { api } from '@/lib/api';
import { save } from '@/lib/download';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';

type Step = { at: 'password' } | { at: 'scan'; secret: string; uri: string } | { at: 'codes'; codes: string[] };

export function TwoStepCard() {
  const { me } = useWorkspace();
  const t = useTranslations('security');
  const format = useFormat();
  const router = useRouter();
  const client = useQueryClient();
  const [open, setOpen] = useState<'on' | 'off' | 'codes' | null>(null);
  const { data: s, error, refetch } = useQuery({ queryKey: ['two-step'], queryFn: () => api<TwoStepState>('/auth/two-step') });
  const done = () => { setOpen(null); void client.invalidateQueries({ queryKey: ['two-step'] }); void client.invalidateQueries({ queryKey: ['sessions'] }); void client.invalidateQueries({ queryKey: ['security-events'] }); router.refresh(); };
  return (
    <Card title={t('title')} action={s && <span className="flex items-center gap-2 text-sm font-medium"><span aria-hidden className={`size-2.5 rounded-full ${s.enabled ? 'bg-good' : 'bg-muted'}`} />{t(s.enabled ? 'on' : 'off')}</span>}>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!s && !error && <Skeleton className="h-16" />}
      {s && !s.enabled && <><p className="mb-5 max-w-prose text-sm text-muted">{t('body')}</p>{s.required && <p className="mb-5 rounded-2xl bg-fill p-4 text-sm font-semibold text-on-fill">{t('required')}</p>}<Button onClick={() => setOpen('on')}><ShieldCheck />{t('turnOn')}</Button></>}
      {s?.enabled && (
        <>
          <p className="text-sm text-muted">{t('since', { date: format.dayLong(s.since!) })}</p>
          <p className={s.codesLeft < 3 ? 'mt-1 text-sm font-medium text-bad' : 'mt-1 text-sm text-muted'}>{t('codesLeft', { count: s.codesLeft })}</p>
          <div className="mt-5 flex flex-wrap gap-2"><Button variant="secondary" onClick={() => setOpen('codes')}>{t('newCodes')}</Button>{!s.required && <Button variant="danger" onClick={() => setOpen('off')}>{t('turnOff')}</Button>}</div>
        </>
      )}
      <Dialog open={open === 'on'} onOpenChange={(o) => !o && done()} title={t('title')}>{open === 'on' && (me.user.hasPassword ? <SetUp done={done} /> : <SetPassword />)}</Dialog>
      <Dialog open={open === 'off' || open === 'codes'} onOpenChange={(o) => !o && done()} title={t(open === 'off' ? 'turnOff' : 'newCodes')}>{(open === 'off' || open === 'codes') && <Confirm what={open} done={done} />}</Dialog>
    </Card>
  );
}

function SetUp({ done }: { done: () => void }) {
  const t = useTranslations('security');
  const [step, setStep] = useState<Step>({ at: 'password' });
  if (step.at === 'password') return <AskPassword next={(r) => setStep({ at: 'scan', ...r })} />;
  if (step.at === 'scan') return <Scan {...step} next={(codes) => setStep({ at: 'codes', codes })} />;
  return <><p className="mb-4 text-sm font-medium" role="status">{t('isOn')}</p><Codes codes={step.codes} done={done} /></>;
}
function AskPassword({ next }: { next: (r: { secret: string; uri: string }) => void }) {
  const t = useTranslations('security');
  const auth = useTranslations('auth');
  const form = useApiForm<{ password: string }, { secret: string; uri: string }>({ schema: twoStepSetupSchema, defaultValues: { password: '' }, submit: (body) => api('/auth/two-step/setup', { method: 'POST', body }), onSuccess: next });
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      <p className="text-sm text-muted">{t('needApp')}</p>
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <PasswordField label={auth('password')} autoComplete="current-password" {...form.field('password')} />
      <Button type="submit" busy={form.mutation.isPending}>{t('next')}</Button>
    </form>
  );
}
function Scan({ secret, uri, next }: { secret: string; uri: string; next: (codes: string[]) => void }) {
  const t = useTranslations('security');
  // Drawn here in the browser: the secret goes to no picture service. The library escapes nothing because it only draws squares.
  const qr = useMemo(() => `data:image/svg+xml,${encodeURIComponent(renderSVG(uri, { border: 2 }))}`, [uri]);
  const form = useApiForm<{ code: string }, { codes: string[] }>({ schema: twoStepEnableSchema as never, defaultValues: { code: '' }, submit: (body) => api('/auth/two-step/enable', { method: 'POST', body }), onSuccess: (r) => next(r.codes) });
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      <p className="text-sm text-muted">{t('scan')}</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={qr} alt={t('qr')} width={208} height={208} className="mx-auto rounded-2xl bg-white" />
      <details className="text-sm"><summary className="cursor-pointer text-muted hover:text-ink">{t('cannotScan')}</summary><p className="mt-2 select-all rounded-xl bg-raised p-3 text-center font-semibold tracking-wider [overflow-wrap:anywhere]">{secret.toUpperCase().match(/.{1,4}/g)!.join(' ')}</p></details>
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <Field label={t('code')} hint={t('codeHint')} inputMode="numeric" autoComplete="one-time-code" maxLength={7} {...form.field('code')} />
      <Button type="submit" busy={form.mutation.isPending}>{t('turnOn')}</Button>
    </form>
  );
}
function Codes({ codes, done }: { codes: string[]; done: () => void }) {
  const t = useTranslations('security');
  const toast = useToast();
  const text = codes.join('\n');
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{t('codesBody')}</p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-2xl bg-raised p-4 text-center font-semibold tabular-nums tracking-wide">{codes.map((c) => <li key={c} className="select-all">{c}</li>)}</ul>
      <div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={() => void navigator.clipboard.writeText(text).then(() => toast(t('copied')))}><Copy />{t('copy')}</Button><Button variant="secondary" onClick={() => save('OmniAI-recovery-codes.txt', `OmniAI\n\n${text}\n`)}><Download />{t('download')}</Button></div>
      <Button className="w-full" onClick={done}>{t('saved')}</Button>
    </div>
  );
}
function Confirm({ what, done }: { what: 'off' | 'codes'; done: () => void }) {
  const t = useTranslations('security');
  const auth = useTranslations('auth');
  const [codes, setCodes] = useState<string[] | null>(null);
  const form = useApiForm<{ password: string; code: string }, { codes: string[] } | void>({
    schema: twoStepConfirmSchema as never, defaultValues: { password: '', code: '' }, submit: (body) => api(`/auth/two-step/${what === 'off' ? 'disable' : 'codes'}`, { method: 'POST', body }), onSuccess: (r) => { if (r) setCodes(r.codes); else done(); },
  });
  if (codes) return <Codes codes={codes} done={done} />;
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      <p className="text-sm text-muted">{t(what === 'off' ? 'offBody' : 'newCodesBody')}</p>
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <PasswordField label={auth('password')} autoComplete="current-password" {...form.field('password')} />
      <Field label={t('code')} hint={t('anyCodeHint')} autoComplete="one-time-code" maxLength={20} {...form.field('code')} />
      <Button type="submit" variant={what === 'off' ? 'danger' : 'primary'} busy={form.mutation.isPending}>{t(what === 'off' ? 'turnOff' : 'newCodes')}</Button>
    </form>
  );
}
