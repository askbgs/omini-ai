'use client';
import { routineSchema, type RoutineItem, type RoutineSchedule } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CircleAlert, Mail, Play, Plus, Sun, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { Button, Card, CheckRow, ConfirmDialog, Dialog, ErrorNote, Field, SelectField, Skeleton, TextArea, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';
import { AssistantFrame, useAssistant } from './frame';

const PATH = '/assistant/routines';
const IDEAS: { key: 'day' | 'week' | 'mail'; icon: LucideIcon; schedule: RoutineSchedule }[] = [
  { key: 'day', icon: Sun, schedule: { every: 'day', time: '07:00', weekdays: [], day: 1 } }, { key: 'week', icon: CalendarClock, schedule: { every: 'week', time: '18:00', weekdays: [6], day: 1 } }, { key: 'mail', icon: Mail, schedule: { every: 'week', time: '08:30', weekdays: [0, 1, 2, 3, 4], day: 1 } },
];
interface Draft { name: string; instructions: string; schedule: RoutineSchedule; byEmail: boolean }

export function Routines() {
  const t = useTranslations('asst');
  const { can } = useWorkspace();
  // A run started by hand appears a moment later, so look closely for a while.
  const watch = useRef(0);
  const { data, error, refetch } = useOrgQuery<RoutineItem[]>(PATH, { enabled: can('assistant.use'), refetchInterval: (q) => (Date.now() < watch.current || q.state.data?.some((r) => r.runs[0]?.status === 'RUNNING') ? 1500 : 30_000) });
  const [form, setForm] = useState<{ id?: string; draft: Draft } | null>(null);
  const blank: Draft = { name: '', instructions: '', schedule: IDEAS[0]!.schedule, byEmail: false };
  return (
    <AssistantFrame title={t('tabs.routines')} action={<Button onClick={() => setForm({ draft: blank })}><Plus />{t('newRoutine')}</Button>}>
      <p className="mb-6 max-w-prose text-muted">{t('routinesIntro')}</p>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-48 rounded-3xl" />}
      <div className="grid items-start gap-4 lg:grid-cols-2">{data?.map((r) => <Routine key={r.id} r={r} onEdit={() => setForm({ id: r.id, draft: r })} onStarted={() => { watch.current = Date.now() + 20_000; }} />)}</div>
      {data && (
        <section className={cn(data.length > 0 && 'mt-10')}>
          <h2 className="mb-3 text-lg font-bold tracking-tight">{t('ideasTitle')}</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {IDEAS.map(({ key, icon: Icon, schedule }) => (
              <button key={key} type="button" onClick={() => setForm({ draft: { name: t(`idea.${key}.name`), instructions: t(`idea.${key}.text`), schedule, byEmail: false } })} className="flex flex-col items-start rounded-3xl border p-5 text-left hover:border-accent">
                <Icon className="mb-3 size-5 text-accent" /><span className="block font-semibold">{t(`idea.${key}.name`)}</span><span className="mt-1 block text-sm text-muted">{t(`idea.${key}.body`)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)} title={t(form?.id ? 'editRoutine' : 'newRoutine')}>{form && <RoutineForm {...form} onDone={() => setForm(null)} />}</Dialog>
    </AssistantFrame>
  );
}

function useWords() {
  const t = useTranslations('asst'), days = useTranslations('wf').raw('weekdays') as string[];
  return (s: RoutineSchedule) => (s.every === 'day' ? t('everyDay', { time: s.time }) : s.every === 'week' ? t('everyWeek', { days: s.weekdays.map((d) => days[d]).join(', '), time: s.time }) : t('everyMonth', { day: s.day, time: s.time }));
}

function Routine({ r, onEdit, onStarted }: { r: RoutineItem; onEdit: () => void; onStarted: () => void }) {
  const t = useTranslations('asst'), agents = useTranslations('agents');
  const { org } = useWorkspace();
  const format = useFormat(), words = useWords(), toast = useToast(), errorText = useErrorText(), client = useQueryClient();
  const [removing, setRemoving] = useState(false);
  const act = useMutation({
    mutationFn: (what: 'run' | 'switch' | 'remove') => (what === 'run' ? api(`${PATH}/${r.id}/run`, { method: 'POST', org: org.id }) : what === 'remove' ? api(`${PATH}/${r.id}`, { method: 'DELETE', org: org.id }) : api(`${PATH}/${r.id}`, { method: 'PATCH', org: org.id, body: { isActive: !r.isActive } })),
    onSuccess: (_x, what) => { setRemoving(false); if (what === 'run') { onStarted(); toast(t('started')); } }, onError: (e) => toast(errorText(e), true), onSettled: () => client.invalidateQueries({ queryKey: ['org', org.id, PATH] }),
  });
  return (
    <Card title={r.name} action={<button type="button" role="switch" aria-checked={r.isActive} aria-label={t('switch', { name: r.name })} disabled={act.isPending} onClick={() => act.mutate('switch')} className={cn('h-7 w-12 rounded-full p-1 transition-colors', r.isActive ? 'bg-fill' : 'bg-line')}><span className={cn('block size-5 rounded-full transition-transform', r.isActive ? 'translate-x-5 bg-on-fill' : 'bg-muted')} /></button>}>
      <p className="font-medium">{words(r.schedule)}</p>
      <p className="text-sm text-muted">{r.isActive && r.nextRunAt ? t('nextRun', { at: format.date(r.nextRunAt) }) : t('off')}{r.byEmail && `, ${t('byEmailShort')}`}</p>
      <p className="mt-3 line-clamp-3 text-sm text-muted [overflow-wrap:anywhere]">{r.instructions}</p>
      {r.errorCode && <p role="alert" className="mt-3 flex gap-2 text-sm text-bad"><CircleAlert className="mt-0.5 size-4 shrink-0" />{errorText(new ApiError(r.errorCode))}</p>}
      {r.runs.length > 0 && (
        <ul className="-mx-2 mt-4 border-t pt-2 text-sm">
          {r.runs.map((x) => <li key={x.id}><Link href={`/assistant?thread=${x.threadId}`} className="flex flex-wrap justify-between gap-x-3 rounded-xl px-2 py-1.5 hover:bg-raised"><span>{format.date(x.createdAt)}</span><span className={cn('text-muted', x.status === 'WAITING_APPROVAL' && 'text-accent', x.status === 'FAILED' && 'text-bad')}>{x.status === 'WAITING_APPROVAL' ? agents('waiting') : x.status === 'FAILED' ? agents('failed') : x.status === 'RUNNING' ? agents('working') : agents('credits', { credits: format.number(Number(x.credits.toFixed(2))) })}</span></Link></li>)}
        </ul>
      )}
      <div className="mt-5 flex flex-wrap gap-2"><Button size="sm" variant="secondary" busy={act.isPending && act.variables === 'run'} onClick={() => act.mutate('run')}><Play />{t('runNow')}</Button><Button size="sm" variant="secondary" onClick={onEdit}>{t('edit')}</Button><Button size="sm" variant="ghost" onClick={() => setRemoving(true)}>{t('delete')}</Button></div>
      <ConfirmDialog open={removing} onOpenChange={setRemoving} busy={act.isPending} onConfirm={() => act.mutate('remove')} title={t('deleteRoutine', { name: r.name })} body={t('deleteRoutineBody')} action={t('delete')} />
    </Card>
  );
}

function RoutineForm({ id, draft, onDone }: { id?: string; draft: Draft; onDone: () => void }) {
  const t = useTranslations('asst'), common = useTranslations('common'), wf = useTranslations('wf'), errors = useTranslations('validation');
  const { org } = useWorkspace();
  const client = useQueryClient();
  const { data: view } = useAssistant();
  const form = useApiForm<Draft>({
    schema: routineSchema as never, defaultValues: { name: draft.name, instructions: draft.instructions, schedule: draft.schedule, byEmail: draft.byEmail },
    submit: ({ name, instructions, schedule, byEmail }) => api(id ? `${PATH}/${id}` : PATH, { method: id ? 'PATCH' : 'POST', org: org.id, body: { name, instructions, schedule: { ...schedule, day: Number(schedule.day) || 1 }, byEmail } }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ['org', org.id, PATH] }); onDone(); },
  });
  const every = form.watch('schedule.every'), weekdays = form.watch('schedule.weekdays') ?? [], wrongDays = form.formState.errors.schedule?.weekdays;
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <Field label={t('routineName')} {...form.field('name')} />
      <TextArea label={t('routineText')} hint={t('routineTextHint')} {...form.field('instructions')} />
      <div className="grid grid-cols-2 gap-3">
        <SelectField label={t('repeatLabel')} {...form.register('schedule.every')}>{(['day', 'week', 'month'] as const).map((e) => <option key={e} value={e}>{t(`every.${e}`)}</option>)}</SelectField>
        <Field label={t('time')} type="time" hint={view && t('zoneHint', { zone: view.settings.timezone })} {...form.field('schedule.time')} />
      </div>
      {every === 'week' && <fieldset><legend className="mb-1.5 text-sm font-medium">{t('onDays')}</legend><div className="flex flex-wrap gap-1.5">{(wf.raw('weekdays') as string[]).map((d, i) => { const on = weekdays.includes(i); return <button key={i} type="button" aria-pressed={on} onClick={() => form.setValue('schedule.weekdays', on ? weekdays.filter((x) => x !== i) : [...weekdays, i].sort(), { shouldValidate: form.formState.isSubmitted })} className={cn('min-h-9 min-w-11 rounded-xl px-2.5 text-sm font-medium', on ? 'bg-fill text-on-fill' : 'bg-raised text-muted hover:text-ink')}>{d}</button>; })}</div>{wrongDays && <p className="mt-1.5 text-sm text-bad">{errors('required')}</p>}</fieldset>}
      {every === 'month' && <Field label={t('onDay')} type="number" min={1} max={31} hint={t('lastDayHint')} {...form.register('schedule.day', { valueAsNumber: true })} />}
      {view?.emailEnabled && <CheckRow className="-mx-3" title={t('byEmail')} {...form.register('byEmail')} />}
      <p className="text-sm text-muted">{t('routineApproval')}</p>
      <Button type="submit" busy={form.mutation.isPending}>{common('save')}</Button>
    </form>
  );
}
