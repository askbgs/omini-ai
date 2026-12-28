'use client';
import { addDays, eventSchema, personalTaskSchema, PRIORITIES, reminderSchema, REPEATS, toWall, type CalendarEvent, type CalendarEvents, type PersonalAccounts, type PersonalTaskItem, type ReminderItem } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bell, CalendarPlus, Check, Flag, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Card, CheckRow, controlStyles, Dialog, ErrorNote, Field, SelectField, Skeleton, TextArea, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';
import { AssistantFrame, useAssistant } from './frame';

const DAYS = 14;
type Open = { kind: 'task'; item: PersonalTaskItem } | { kind: 'reminder'; item?: ReminderItem } | { kind: 'event'; item?: CalendarEvent } | null;

const useReload = () => { const client = useQueryClient(), { org } = useWorkspace(); return () => client.invalidateQueries({ queryKey: ['org', org.id], predicate: (q) => /^\/assistant\/(tasks|reminders|events)/.test(String(q.queryKey[2])) }); };

export function Plan() {
  const t = useTranslations('asst');
  const { data: view, error } = useAssistant();
  const [open, setOpen] = useState<Open>(null);
  const zone = view?.settings.timezone;
  const today = zone ? toWall(new Date(), zone).slice(0, 10) : '';
  const close = () => setOpen(null);
  return (
    <AssistantFrame title={t('tabs.plan')}>
      {error && <ErrorNote error={error} />}
      {zone && (
        <div className="grid items-start gap-4 lg:grid-cols-[1.1fr_1fr]">
          <Tasks today={today} onOpen={(item) => setOpen({ kind: 'task', item })} />
          <Agenda today={today} zone={zone} onOpen={setOpen} />
        </div>
      )}
      {!zone && !error && <Skeleton className="h-96 rounded-3xl" />}
      <Dialog open={open?.kind === 'task'} onOpenChange={(o) => !o && close()} title={t('task')}>{open?.kind === 'task' && <TaskForm item={open.item} onDone={close} />}</Dialog>
      <Dialog open={open?.kind === 'reminder'} onOpenChange={(o) => !o && close()} title={t(open?.kind === 'reminder' && open.item ? 'reminder' : 'newReminder')}>{open?.kind === 'reminder' && <ReminderForm item={open.item} today={today} zone={zone!} byEmail={!!view?.settings.remindByEmail && view.emailEnabled} onDone={close} />}</Dialog>
      <Dialog open={open?.kind === 'event'} onOpenChange={(o) => !o && close()} title={t(open?.kind === 'event' && open.item ? 'event' : 'newEvent')}>{open?.kind === 'event' && <EventForm item={open.item} today={today} zone={zone!} onDone={close} />}</Dialog>
    </AssistantFrame>
  );
}

// --- Tasks ---

function Tasks({ today, onOpen }: { today: string; onOpen: (t: PersonalTaskItem) => void }) {
  const t = useTranslations('asst');
  const { org } = useWorkspace();
  const reload = useReload(), toast = useToast(), errorText = useErrorText(), format = useFormat();
  const [done, setDone] = useState(false);
  const { data, error, refetch } = useOrgQuery<PersonalTaskItem[]>(`/assistant/tasks${done ? '?view=done' : ''}`);
  const form = useApiForm<{ title: string; dueOn: string }>({
    schema: personalTaskSchema.pick({ title: true }).loose() as never, defaultValues: { title: '', dueOn: '' }, submit: (v) => api('/assistant/tasks', { method: 'POST', org: org.id, body: { title: v.title, dueOn: v.dueOn || null } }), onSuccess: async () => { form.reset(); setDone(false); await reload(); },
  });
  const tick = useMutation({ mutationFn: (x: PersonalTaskItem) => api(`/assistant/tasks/${x.id}`, { method: 'PATCH', org: org.id, body: { done: !x.doneAt } }), onSuccess: reload, onError: (e) => toast(errorText(e), true) });
  const groups = done ? [['done', data ?? []] as const] : ([
    ['overdue', data?.filter((x) => x.dueOn && x.dueOn < today) ?? []], ['today', data?.filter((x) => x.dueOn === today) ?? []], ['later', data?.filter((x) => x.dueOn && x.dueOn > today) ?? []], ['noDate', data?.filter((x) => !x.dueOn) ?? []],
  ] as const);
  return (
    <Card title={t('tasks')} action={<Button size="sm" variant="ghost" aria-pressed={done} onClick={() => setDone(!done)}>{t(done ? 'showOpen' : 'showDone')}</Button>}>
      <form method="post" onSubmit={form.onSubmit} noValidate className="mb-5 flex flex-wrap items-start gap-2">
        <div className="min-w-48 flex-1"><input aria-label={t('newTask')} placeholder={t('newTask')} className={controlStyles} aria-invalid={!!form.field('title').error} {...withoutError(form.field('title'))} /></div>
        <input type="date" aria-label={t('due')} className={cn(controlStyles, 'w-40')} {...withoutError(form.field('dueOn'))} />
        <Button type="submit" size="icon" className="size-11" aria-label={t('addTask')} busy={form.mutation.isPending}>{!form.mutation.isPending && <Plus className="size-5!" />}</Button>
      </form>
      {(error ?? form.mutation.error) && <ErrorNote error={error ?? form.mutation.error} onRetry={error ? () => void refetch() : undefined} />}
      {!data && !error && <Skeleton className="h-40" />}
      {data?.length === 0 && <p className="text-sm text-muted">{t(done ? 'noneDone' : 'noTasks')}</p>}
      <div className="space-y-6">
        {groups.filter(([, list]) => list.length).map(([key, list]) => (
          <section key={key}>
            {!done && <h3 className={cn('mb-1 text-sm font-semibold', key === 'overdue' ? 'text-bad' : 'text-muted')}>{t(`groups.${key as 'today'}`)}</h3>}
            <ul className="-mx-2">
              {list.map((x) => (
                <li key={x.id} className="flex items-start gap-1 rounded-xl hover:bg-raised">
                  <button type="button" role="checkbox" aria-checked={!!x.doneAt} aria-label={t('tick', { title: x.title })} disabled={tick.isPending} onClick={() => tick.mutate(x)} className="grid size-10 shrink-0 place-items-center">
                    <span className={cn('grid size-5 place-items-center rounded-full border-2', x.doneAt || (tick.isPending && tick.variables?.id === x.id) ? 'border-fill bg-fill text-on-fill' : 'border-muted hover:border-accent')}>{x.doneAt && <Check className="size-3.5" strokeWidth={3} />}</span>
                  </button>
                  <button type="button" onClick={() => onOpen(x)} className="min-w-0 flex-1 py-2 pr-2 text-left">
                    <span className={cn('block [overflow-wrap:anywhere]', x.doneAt && 'text-muted line-through')}>{x.title}</span>
                    <span className="flex flex-wrap items-center gap-x-3 text-sm text-muted">
                      {x.priority === 'HIGH' && !x.doneAt && <span className="inline-flex items-center gap-1 text-accent"><Flag className="size-3.5" />{t('priority.HIGH')}</span>}
                      {x.dueOn && x.dueOn !== today && !x.doneAt && <span>{format.dayShort(`${x.dueOn}T12:00:00`)}</span>}{x.project && <span className="[overflow-wrap:anywhere]">{x.project}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Card>
  );
}
const withoutError = <T extends { error?: string }>({ error: _, ...rest }: T) => rest;

function TaskForm({ item, onDone }: { item: PersonalTaskItem; onDone: () => void }) {
  const t = useTranslations('asst'), common = useTranslations('common');
  const { org } = useWorkspace();
  const reload = useReload();
  const done = async () => { await reload(); onDone(); };
  const path = `/assistant/tasks/${item.id}`;
  const form = useApiForm<{ title: string; notes: string; dueOn: string; priority: string; project: string }>({
    schema: personalTaskSchema.pick({ title: true, notes: true, project: true }).loose() as never, defaultValues: { title: item.title, notes: item.notes, dueOn: item.dueOn ?? '', priority: item.priority, project: item.project },
    submit: (v) => api(path, { method: 'PATCH', org: org.id, body: { ...v, dueOn: v.dueOn || null } }), onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => api(path, { method: 'DELETE', org: org.id }), onSuccess: done });
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      {(form.mutation.error ?? remove.error) && <ErrorNote error={form.mutation.error ?? remove.error} />}
      <Field label={t('what')} {...form.field('title')} />
      <div className="grid grid-cols-2 gap-3"><Field label={t('due')} type="date" {...form.field('dueOn')} /><SelectField label={t('priorityLabel')} {...form.register('priority')}>{PRIORITIES.map((p) => <option key={p} value={p}>{t(`priority.${p}`)}</option>)}</SelectField></div>
      <Field label={t('project')} {...form.field('project')} />
      <TextArea label={t('notes')} {...form.field('notes')} />
      <div className="flex justify-between gap-2"><Button type="submit" busy={form.mutation.isPending}>{common('save')}</Button><Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}><Trash2 />{t('delete')}</Button></div>
    </form>
  );
}

// --- Calendar and reminders ---

function Agenda({ today, zone, onOpen }: { today: string; zone: string; onOpen: (o: Open) => void }) {
  const t = useTranslations('asst');
  const format = useFormat(), errorText = useErrorText();
  const [from, setFrom] = useState(today);
  const reminders = useOrgQuery<ReminderItem[]>('/assistant/reminders'), accounts = useOrgQuery<PersonalAccounts>('/assistant/accounts');
  const calendars = accounts.data?.accounts.filter((a) => a.purpose === 'CALENDAR') ?? [];
  const events = useOrgQuery<CalendarEvents>(`/assistant/events?from=${from}&days=${DAYS}`, { enabled: calendars.length > 0, staleTime: 60_000, placeholderData: (d) => d });
  const until = addDays(from, DAYS);
  const days = Array.from({ length: DAYS }, (_, i) => addDays(from, i)).map((day) => ({
    day,
    events: (events.data?.events ?? []).filter((e) => { const [s, n] = e.allDay ? [e.starts, e.ends] : [toWall(new Date(e.starts), zone).slice(0, 10), toWall(new Date(new Date(e.ends).getTime() - 1), zone).slice(0, 10)]; return s <= day && (n >= day || s === day); }),
    reminders: (reminders.data ?? []).filter((r) => r.isActive && r.at.slice(0, 10) === day),
  })).filter((d) => d.events.length || d.reminders.length);
  const later = (reminders.data ?? []).filter((r) => r.isActive && r.at.slice(0, 10) >= until), time = (iso: string) => toWall(new Date(iso), zone).slice(11);
  const reminder = (r: ReminderItem, date?: boolean) => (
    <li key={r.id}><button type="button" onClick={() => onOpen({ kind: 'reminder', item: r })} className="flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left hover:bg-raised">
      <span className="w-12 shrink-0 tabular-nums text-muted">{r.at.slice(11)}</span><Bell className="mt-1 size-4 shrink-0 text-accent" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{r.text}{(date || r.repeat !== 'NONE') && <span className="block text-sm text-muted">{[date && format.day(`${r.at}:00`), r.repeat !== 'NONE' && t(`repeat.${r.repeat}`)].filter(Boolean).join(', ')}</span>}</span>
    </button></li>
  );
  return (
    <Card title={t('next', { n: DAYS })} action={<div className="flex gap-1">
      <Button size="sm" variant="secondary" onClick={() => onOpen({ kind: 'reminder' })}><Bell />{t('reminder')}</Button>
      {calendars.some((c) => c.canWrite) && <Button size="sm" variant="secondary" onClick={() => onOpen({ kind: 'event' })}><CalendarPlus />{t('event')}</Button>}
    </div>}>
      <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
        <Button size="sm" variant="ghost" disabled={from <= today} onClick={() => setFrom(addDays(from, -DAYS) < today ? today : addDays(from, -DAYS))}>{t('earlier')}</Button>
        <span className="text-muted">{format.dayShort(`${from}T12:00:00`)} – {format.dayShort(`${addDays(until, -1)}T12:00:00`)}</span>
        <Button size="sm" variant="ghost" onClick={() => setFrom(until)}>{t('laterDays')}</Button>
      </div>
      {(reminders.error ?? events.error ?? accounts.error) && <ErrorNote error={reminders.error ?? events.error ?? accounts.error} />}
      {events.data?.problems.map((p) => <p key={p.name} role="alert" className="mb-3 text-sm text-bad [overflow-wrap:anywhere]">{p.name}: {errorText(new ApiError(p.errorCode))}</p>)}
      {(reminders.isPending || (calendars.length > 0 && events.isPending)) && <Skeleton className="h-40" />}
      {reminders.data && !(calendars.length && events.isPending) && !days.length && <p className="text-sm text-muted">{t('nothingPlanned')}</p>}
      <div className="space-y-5">
        {days.map((d) => (
          <section key={d.day}>
            <h3 className={cn('mb-1 text-sm font-semibold', d.day === today ? 'text-accent' : 'text-muted')}>{d.day === today ? t('groups.today') : format.day(`${d.day}T12:00:00`)}</h3>
            <ul className="-mx-2">
              {[...d.events.map((e) => ({ at: e.allDay || toWall(new Date(e.starts), zone).slice(0, 10) < d.day ? '' : time(e.starts), node: (
                <li key={`${e.connectionId}${e.id}`}><button type="button" disabled={!e.canWrite} onClick={() => onOpen({ kind: 'event', item: e })} className="flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left enabled:hover:bg-raised">
                  <span className="w-12 shrink-0 tabular-nums text-muted">{e.allDay ? t('allDayShort') : toWall(new Date(e.starts), zone).slice(0, 10) < d.day ? '…' : time(e.starts)}</span><span className="mt-1 h-4 w-1 shrink-0 rounded-full bg-fill" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{e.title}<span className="block text-sm text-muted">{[!e.allDay && `${time(e.starts)}–${time(e.ends)}`, e.location, calendars.length > 1 && e.calendar].filter(Boolean).join(', ')}</span></span>
                </button></li>) })), ...d.reminders.map((r) => ({ at: r.at.slice(11), node: reminder(r) }))].sort((a, b) => a.at.localeCompare(b.at)).map((x) => x.node)}
            </ul>
          </section>
        ))}
        {later.length > 0 && <section><h3 className="mb-1 text-sm font-semibold text-muted">{t('laterReminders')}</h3><ul className="-mx-2">{later.map((r) => reminder(r, true))}</ul></section>}
      </div>
      {accounts.data && !calendars.length && <p className="mt-6 border-t pt-4 text-sm text-muted">{t.rich('noCalendar', { a: (c) => <Link href="/assistant/settings" className="font-medium text-accent underline underline-offset-4">{c}</Link> })}</p>}
    </Card>
  );
}

function ReminderForm({ item, today, zone, byEmail, onDone }: { item?: ReminderItem; today: string; zone: string; byEmail: boolean; onDone: () => void }) {
  const t = useTranslations('asst'), common = useTranslations('common');
  const { org } = useWorkspace();
  const reload = useReload();
  const done = async () => { await reload(); onDone(); };
  const path = `/assistant/reminders${item ? `/${item.id}` : ''}`;
  const form = useApiForm<{ text: string; at: string; repeat: string }>({
    schema: reminderSchema as never, defaultValues: { text: item?.text ?? '', at: item?.at ?? `${addDays(today, 1)}T09:00`, repeat: item?.repeat ?? 'NONE' }, submit: ({ text, at, repeat }) => api(path, { method: item ? 'PATCH' : 'POST', org: org.id, body: { text, at, repeat } }), onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => api(path, { method: 'DELETE', org: org.id }), onSuccess: done });
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      {(form.mutation.error ?? remove.error) && <ErrorNote error={form.mutation.error ?? remove.error} />}
      <Field label={t('remindOf')} {...form.field('text')} />
      <Field label={t('when')} type="datetime-local" hint={t('zoneHint', { zone })} {...form.field('at')} />
      <SelectField label={t('repeatLabel')} {...form.register('repeat')}>{REPEATS.map((r) => <option key={r} value={r}>{t(`repeat.${r}`)}</option>)}</SelectField>
      <p className="text-sm text-muted">{t(byEmail ? 'ringsMail' : 'rings')}</p>
      <div className="flex justify-between gap-2"><Button type="submit" busy={form.mutation.isPending}>{common('save')}</Button>{item && <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}><Trash2 />{t('delete')}</Button>}</div>
    </form>
  );
}

function EventForm({ item, today, zone, onDone }: { item?: CalendarEvent; today: string; zone: string; onDone: () => void }) {
  const t = useTranslations('asst'), common = useTranslations('common');
  const { org } = useWorkspace();
  const reload = useReload();
  const { data } = useOrgQuery<PersonalAccounts>('/assistant/accounts');
  const calendars = data?.accounts.filter((a) => a.purpose === 'CALENDAR' && a.canWrite) ?? [];
  const done = async () => { await reload(); onDone(); };
  const wall = (v: string) => (item!.allDay ? `${v}T09:00` : toWall(new Date(v), zone));
  const form = useApiForm<{ connectionId: string; title: string; allDay: boolean; starts: string; ends: string; location: string; notes: string }>({
    schema: eventSchema as never, defaultValues: { connectionId: item?.connectionId ?? calendars[0]?.id ?? '', title: item?.title ?? '', allDay: item?.allDay ?? false, starts: item ? wall(item.starts) : `${today}T09:00`, ends: item ? wall(item.ends) : `${today}T10:00`, location: item?.location ?? '', notes: item?.notes ?? '' },
    submit: (body) => api(`/assistant/events${item ? `/${encodeURIComponent(item.id)}` : ''}`, { method: item ? 'PATCH' : 'POST', org: org.id, body }), onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => api(`/assistant/events/${encodeURIComponent(item!.id)}?connectionId=${item!.connectionId}`, { method: 'DELETE', org: org.id }), onSuccess: done });
  const allDay = form.watch('allDay');
  // Whole days only need a date; the hours behind it are kept for when the box is cleared again.
  const at = (k: 'starts' | 'ends') => { const v = form.watch(k); return allDay ? <Field label={t(k)} type="date" value={v.slice(0, 10)} error={form.field(k).error} onChange={(e) => form.setValue(k, `${e.target.value}T${v.slice(11) || '09:00'}`)} /> : <Field label={t(k)} type="datetime-local" {...form.field(k)} />; };
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      {(form.mutation.error ?? remove.error) && <ErrorNote error={form.mutation.error ?? remove.error} />}
      <Field label={t('what')} {...form.field('title')} />
      <CheckRow className="-mx-3" title={t('allDay')} {...form.register('allDay')} />
      {at('starts')}{at('ends')}
      {!item && calendars.length > 1 && <SelectField label={t('calendar')} {...form.register('connectionId')}>{calendars.map((c) => <option key={c.id} value={c.id}>{c.account}</option>)}</SelectField>}
      <Field label={t('location')} {...form.field('location')} />
      <TextArea label={t('notes')} {...form.field('notes')} />
      <div className="flex justify-between gap-2"><Button type="submit" busy={form.mutation.isPending}>{common('save')}</Button>{item && <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}><Trash2 />{t('delete')}</Button>}</div>
    </form>
  );
}
