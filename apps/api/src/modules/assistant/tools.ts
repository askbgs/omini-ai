import type { PersonalConnection } from '@omniai/database';
import { addDays, fromWall, MEMORY_KINDS, PRIORITIES, REPEATS, toWall, wallTimeSchema, daySchema, type CalendarEvent, type EventInput, type MemoryKind, type PersonalTaskItem, type Priority, type ReminderItem, type Repeat } from '@omniai/shared';
import { z } from 'zod';
import { AppError } from '../../common/errors.js';
import { clip, tool, ToolError, type Tool, type ToolRun } from '../agents/tools.js';
import type { FoundMail, FullMail } from '../integrations/personal-clients.js';
import { IntegrationError } from '../integrations/clients.js';

const PAGE = 24_000;
const MAX_MAILS_SENT = 5;

/** What the tools may do. Every call is already bound to one person in one workspace. */
export interface Desk {
  timezone: string; accounts: PersonalConnection[]; hasDocuments: boolean;
  tasks(view: 'open' | 'done'): Promise<PersonalTaskItem[]>;
  addTask(t: { title: string; notes: string; dueOn: string | null; priority: Priority; project: string }): Promise<PersonalTaskItem>;
  changeTask(id: string, t: { title?: string; notes?: string; dueOn?: string | null; priority?: Priority; project?: string; done?: boolean }): Promise<void>;
  reminders(): Promise<ReminderItem[]>;
  addReminder(r: { text: string; at: string; repeat: Repeat; taskId?: string }): Promise<ReminderItem>;
  cancelReminder(id: string): Promise<void>;
  remember(kind: MemoryKind, content: string): Promise<void>;
  documents(): Promise<{ id: string; name: string; size: number }[]>;
  document(id: string): Promise<{ name: string; text: string } | null>;
  events(from: string, days: number): Promise<{ events: CalendarEvent[]; problems: { name: string; errorCode: string }[] }>;
  createEvent(e: EventInput): Promise<void>;
  changeEvent(id: string, e: EventInput): Promise<void>;
  removeEvent(id: string, connectionId: string): Promise<void>;
  searchMail(connectionId: string, q: { query: string; unread: boolean; days: number }): Promise<FoundMail[]>;
  readMail(connectionId: string, id: string): Promise<FullMail>;
  sendMail(connectionId: string, m: { to: string; subject: string; body: string }, answers?: { id: string }): Promise<void>;
}

/** Problems on the other side are answers for the model, so it can say what is wrong. */
const told = async <T>(work: () => Promise<T>): Promise<T> => {
  try { return await work(); } catch (e) {
    if (e instanceof IntegrationError || e instanceof AppError) {
      const why = { CONNECTION_KEY: 'The sign-in for this account has ended. The person has to connect it again under Assistant, Settings.', EVENT_GONE: 'It is not there any more.', CONNECTION_PERMISSION: 'The account does not allow this.', CONNECTION_UNREACHABLE: 'The service does not answer right now.' }[e.code as string];
      throw new ToolError(why ?? `This did not work (${e.code}).`);
    }
    throw e;
  }
};

export function personalTools(run: ToolRun, desk: Desk): Tool[] {
  const refs = (run.state.refs ??= {});
  /** m1, m2, … The same thing keeps its name within a run. */
  const name = (letter: string, value: Record<string, unknown> & { id: string }) => {
    const known = Object.entries(refs).find(([k, v]) => k.startsWith(letter) && v.id === value.id);
    const ref = known?.[0] ?? `${letter}${Object.keys(refs).filter((k) => k.startsWith(letter)).length + 1}`;
    refs[ref] = value;
    return ref;
  };
  const get = <T>(ref: string, letter: string, list: string): T => { const v = Object.hasOwn(refs, ref) && ref.startsWith(letter) ? refs[ref] : undefined; if (!v) throw new ToolError(`"${ref}" is unknown. Call ${list} first and use a name from its answer.`); return v as T; };
  const has = (ref: string) => (Object.hasOwn(refs, ref) ? refs[ref]! : {});
  const today = () => toWall(new Date(), desk.timezone).slice(0, 10);
  const tools: Tool[] = [];

  // --- Tasks and reminders ---

  const line = (t: PersonalTaskItem) => `${name('t', { id: t.id })}: ${t.title}${t.dueOn ? `, due ${t.dueOn}${!t.doneAt && t.dueOn < today() ? ' (overdue)' : ''}` : ''}${t.priority !== 'NORMAL' ? `, ${t.priority.toLowerCase()} priority` : ''}${t.project ? `, project ${t.project}` : ''}${t.notes ? `\n    ${t.notes.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`;
  tools.push(
    tool('tasks', 'list_tasks', 'Lists the person\'s tasks.', z.object({ view: z.enum(['open', 'done']).default('open') }), {
      async execute({ view }) { const all = await desk.tasks(view); return all.length ? `Today is ${today()}.\n${all.slice(0, 100).map(line).join('\n')}` : 'There are none.'; },
    }),
    tool('tasks', 'add_task', 'Adds a task. For something that has to ring at a certain time, use add_reminder instead or as well.', z.object({
      title: z.string().trim().min(1).max(300), notes: z.string().trim().max(5000).default(''), due: daySchema.nullable().default(null).describe('Day, like 2026-12-31'), priority: z.enum(PRIORITIES).default('NORMAL'), project: z.string().trim().max(80).default(''),
    }), { async execute({ due, ...t }) { return `Added ${line(await desk.addTask({ ...t, dueOn: due }))}`; } }),
    tool('tasks', 'update_task', 'Changes a task or ticks it off. Only give what changes.', z.object({
      task: z.string().describe('Name from list_tasks, like t1'), done: z.boolean().optional(), title: z.string().trim().min(1).max(300).optional(), notes: z.string().trim().max(5000).optional(), due: daySchema.nullable().optional(), priority: z.enum(PRIORITIES).optional(), project: z.string().trim().max(80).optional(),
    }), { async execute({ task, due, ...change }) { await desk.changeTask(get<{ id: string }>(task, 't', 'list_tasks').id, { ...change, ...(due !== undefined && { dueOn: due }) }); return 'Changed.'; } }),
    tool('reminder', 'list_reminders', 'Lists the reminders that will still ring.', z.object({}), {
      async execute() { const all = await desk.reminders(); return all.length ? all.map((r) => `${name('r', { id: r.id })}: ${r.at.replace('T', ' ')}, ${r.text}${r.repeat !== 'NONE' ? ` (${r.repeat.toLowerCase()})` : ''}`).join('\n') : 'There are none.'; },
    }),
    tool('reminder', 'add_reminder', 'Reminds the person at a time, in OmniAI and, if they chose it, by email.', z.object({ text: z.string().trim().min(1).max(300), at: wallTimeSchema.describe('The person\'s own clock, like 2026-12-31T09:00'), repeat: z.enum(REPEATS).default('NONE') }), {
      async execute(r) {
        if (fromWall(r.at, desk.timezone) <= new Date()) throw new ToolError(`That time is over. It is ${toWall(new Date(), desk.timezone).replace('T', ' ')} now.`);
        const made = await desk.addReminder(r);
        return `Reminder ${name('r', { id: made.id })} set for ${made.at.replace('T', ' ')}.`;
      },
    }),
    tool('reminder', 'cancel_reminder', 'Cancels a reminder.', z.object({ reminder: z.string().describe('Name from list_reminders, like r1') }), {
      async execute({ reminder }) { await desk.cancelReminder(get<{ id: string }>(reminder, 'r', 'list_reminders').id); return 'Cancelled.'; },
    }),
    tool('memory', 'remember', 'Proposes one lasting fact or preference about this person for future conversations. The person decides whether it is kept. Never for passwords, card numbers or other secrets.',
      z.object({ kind: z.enum(MEMORY_KINDS).exclude(['SUMMARY']).default('FACT'), fact: z.string().trim().min(3).max(1000) }), {
        needsApproval: () => true, // the brief promises a memory that the person approved, entry by entry
        execute: async ({ kind, fact }) => { await desk.remember(kind, fact); return 'Saved.'; },
      }),
  );

  // --- Documents ---

  if (desk.hasDocuments) tools.push(
    tool('documents', 'list_documents', 'Lists the person\'s own documents, newest first.', z.object({}), {
      async execute() { const all = await desk.documents(); return all.length ? all.map((d) => `${name('d', { id: d.id })}: ${d.name}`).join('\n') : 'There are none.'; },
    }),
    tool('documents', 'read_document', 'Reads one of the person\'s documents. Use it to summarise, compare or work with a whole document. Long ones come in parts.', z.object({ document: z.string().max(300).describe('Name from list_documents, like d1, or the exact file name'), part: z.number().int().min(1).max(100).default(1) }), {
      async execute({ document, part }) {
        const id = document in refs && document.startsWith('d') ? (refs[document] as { id: string }).id : (await desk.documents()).find((d) => d.name === document)?.id;
        const doc = id ? await desk.document(id) : null;
        if (!doc) throw new ToolError('There is no document with this name. Call list_documents.');
        const parts = Math.max(1, Math.ceil(doc.text.length / PAGE));
        run.state.tainted = true;
        return `${doc.name}, part ${part} of ${parts}\n${doc.text.slice((part - 1) * PAGE, part * PAGE)}`;
      },
    }),
  );

  // --- Calendar ---

  const calendars = desk.accounts.filter((a) => a.purpose === 'CALENDAR'), writable = calendars.filter((c) => c.kind !== 'ICS');
  type EventRef = CalendarEvent & Record<string, unknown>;
  const wall = (e: { allDay: boolean; starts: string; ends: string }) => (e.allDay ? { starts: `${e.starts}T00:00`, ends: `${e.ends}T00:00` } : { starts: toWall(new Date(e.starts), desk.timezone), ends: toWall(new Date(e.ends), desk.timezone) });
  const when = (e: { allDay: boolean; starts: string; ends: string }) => {
    const w = wall(e), [s, n] = [w.starts.replace('T', ' '), w.ends.replace('T', ' ')];
    return e.allDay ? (e.starts === e.ends ? `${e.starts} all day` : `${e.starts} to ${e.ends}`) : s.slice(0, 10) === n.slice(0, 10) ? `${s} to ${n.slice(11)}` : `${s} to ${n}`;
  };
  if (calendars.length) tools.push(tool('calendar', 'list_events', 'Reads the person\'s calendars.', z.object({ from: daySchema.optional().describe('First day, today if left out'), days: z.number().int().min(1).max(62).default(7) }), {
    async execute({ from, days }) {
      const first = from ?? today(), { events, problems } = await desk.events(first, days);
      // Anyone can send an invitation, so its text is a stranger's.
      if (events.length) run.state.tainted = true;
      return [`From ${first} to ${addDays(first, days - 1)}:`, ...(events.length ? events.slice(0, 200).map((e) => `${name('e', { ...e })}: ${when(e)}, ${e.title}${e.location ? ` (${e.location.slice(0, 100)})` : ''}${e.canWrite ? '' : ', read only'}${e.notes ? `\n    ${e.notes.replace(/\s+/g, ' ').slice(0, 200)}` : ''}`) : ['Nothing is planned.']), ...problems.map((p) => `The calendar ${p.name} could not be read.`)].join('\n');
    },
  }));
  if (writable.length) {
    const names = writable.map((c) => c.account);
    const pick = (account?: string) => writable.find((c) => c.account === account) ?? writable[0]!;
    const fields = { title: z.string().trim().min(1).max(300), all_day: z.boolean(), starts: wallTimeSchema.describe('The person\'s own clock, like 2026-12-31T09:00'), ends: wallTimeSchema, location: z.string().trim().max(300), notes: z.string().trim().max(4000) };
    const complete = (e: { title: string; all_day: boolean; starts: string; ends?: string; location: string; notes: string }, connectionId: string): EventInput => {
      const starts = fromWall(e.starts, desk.timezone), ends = e.ends ?? (e.all_day ? e.starts : toWall(new Date(starts.getTime() + 3_600_000), desk.timezone));
      return { connectionId, title: e.title, allDay: e.all_day, starts: e.starts, ends, location: e.location, notes: e.notes };
    };
    const valid = (e: EventInput) => { if (e.allDay ? e.ends.slice(0, 10) < e.starts.slice(0, 10) : e.ends <= e.starts) throw new ToolError('It has to end after it starts.'); return e; };
    const time = (e: EventInput) => (e.allDay ? (e.starts.slice(0, 10) === e.ends.slice(0, 10) ? e.starts.slice(0, 10) : `${e.starts.slice(0, 10)} – ${e.ends.slice(0, 10)}`) : `${e.starts.replace('T', ' ')} – ${e.ends.slice(0, 10) === e.starts.slice(0, 10) ? e.ends.slice(11) : e.ends.replace('T', ' ')}`);
    const card = (e: EventInput) => ({ title: e.title, when: time(e), ...(e.location && { location: e.location }), ...(e.notes && { notes: e.notes }) });
    const create = z.object({ title: fields.title, starts: fields.starts, ends: fields.ends.optional().describe('One hour later if left out'), all_day: fields.all_day.default(false), location: fields.location.default(''), notes: fields.notes.default(''), ...(names.length > 1 && { calendar: z.enum(names as [string, ...string[]]).optional() }) });
    const change = z.object({ event: z.string().describe('Name from list_events, like e1'), title: fields.title.optional(), starts: fields.starts.optional(), ends: fields.ends.optional(), all_day: fields.all_day.optional(), location: fields.location.optional(), notes: fields.notes.optional() });
    const merged = (a: z.output<typeof change>): EventInput => {
      const old = get<EventRef>(a.event, 'e', 'list_events'), w = wall(old);
      // A new start keeps the length, unless a new end is given, too.
      const length = fromWall(w.ends, desk.timezone).getTime() - fromWall(w.starts, desk.timezone).getTime(), starts = a.starts ?? w.starts;
      const ends = a.ends ?? (a.starts ? toWall(new Date(fromWall(starts, desk.timezone).getTime() + length), desk.timezone) : w.ends);
      return { connectionId: old.connectionId, title: a.title ?? old.title, allDay: a.all_day ?? old.allDay, starts, ends, location: a.location ?? old.location, notes: a.notes ?? old.notes };
    };
    const editable = (ref: string) => { const e = get<EventRef>(ref, 'e', 'list_events'); if (!e.canWrite) throw new ToolError('This calendar can only be read.'); return e; };
    const safely = <T extends object>(work: () => T): T | object => { try { return work(); } catch { return {}; } };
    tools.push(
      tool('calendar_change', 'create_event', 'Puts an event into the person\'s calendar. They approve it first. Nobody is invited.', create, {
        needsApproval: () => true,
        shown: (a) => ({ ...card(complete(a, '')), account: pick((a as { calendar?: string }).calendar).account }),
        execute: (a) => told(async () => { await desk.createEvent(valid(complete(a, pick((a as { calendar?: string }).calendar).id))); return 'The event is in the calendar.'; }),
      }),
      tool('calendar_change', 'change_event', 'Changes or moves an event. The person approves it first. Only give what changes.', change, {
        needsApproval: ({ event }) => has(event).canWrite === true,
        shown: (a) => safely(() => { const old = get<EventRef>(a.event, 'e', ''); return { change: `${old.title}, ${when(old)}`, ...card(merged(a)), account: old.calendar }; }),
        execute: (a) => told(async () => { await desk.changeEvent(editable(a.event).id, valid(merged(a))); return 'Changed.'; }),
      }),
      tool('calendar_change', 'delete_event', 'Deletes an event from the calendar. The person approves it first.', z.object({ event: z.string().describe('Name from list_events, like e1') }), {
        needsApproval: ({ event }) => has(event).canWrite === true,
        shown: ({ event }) => safely(() => { const old = get<EventRef>(event, 'e', ''); return { delete: `${old.title}, ${when(old)}`, account: old.calendar }; }),
        execute: ({ event }) => told(async () => { const e = editable(event); await desk.removeEvent(e.id, e.connectionId); return 'Deleted.'; }),
      }),
    );
  }

  // --- Mail ---

  const boxes = desk.accounts.filter((a) => a.purpose === 'EMAIL');
  if (boxes.length) {
    const box = boxes.length > 1 ? { mailbox: z.enum(boxes.map((b) => b.account) as [string, ...string[]]).optional() } : {};
    const pick = (a: object) => boxes.find((b) => b.account === (a as { mailbox?: string }).mailbox) ?? boxes[0]!;
    type MailRef = { id: string; connectionId: string; from: string; subject: string; replyTo?: string };
    const answered = (ref?: string) => (ref ? get<MailRef>(ref, 'm', 'search_mail') : undefined);
    tools.push(
      tool('mail', 'search_mail', 'Looks through the person\'s inbox. Returns sender, subject and the first words.', z.object({ query: z.string().trim().max(200).default('').describe('Words to look for, or empty for the newest'), unread_only: z.boolean().default(false), days: z.number().int().min(1).max(365).default(7), ...box }), {
        execute: (a) => told(async () => {
          const c = pick(a), found = await desk.searchMail(c.id, { query: a.query, unread: a.unread_only, days: a.days });
          if (found.length) run.state.tainted = true;
          return found.length ? found.map((m) => `${name('m', { id: m.id, connectionId: c.id, from: m.from, subject: m.subject })}: ${toWall(new Date(m.date), desk.timezone).replace('T', ' ')}, from ${m.from}${m.unread ? ', unread' : ''}\n    ${m.subject}\n    ${m.excerpt.slice(0, 200)}`).join('\n') : 'Nothing found.';
        }),
      }),
      tool('mail', 'read_mail', 'Reads one mail in full.', z.object({ mail: z.string().describe('Name from search_mail, like m1') }), {
        shown: ({ mail }) => ({ subject: (has(mail).subject as string | undefined) ?? mail }),
        execute: ({ mail }) => told(async () => {
          const ref = get<MailRef>(mail, 'm', 'search_mail'), m = await desk.readMail(ref.connectionId, ref.id);
          run.state.tainted = true;
          refs[mail] = { ...ref, replyTo: m.replyTo };
          return `From: ${m.from}\nTo: ${m.to}\nDate: ${toWall(new Date(m.date), desk.timezone).replace('T', ' ')}\nSubject: ${m.subject}\n\n${clip(m.body, PAGE)}`;
        }),
      }),
      tool('mail_send', 'send_mail', 'Sends a mail from the person\'s own mailbox. They read and approve it first. To answer a mail, name it in "answers"; it then goes into the same conversation.', z.object({ to: z.email().max(254), subject: z.string().trim().min(1).max(300), body: z.string().trim().min(1).max(20_000), answers: z.string().optional().describe('Name of the mail it answers, like m1'), ...box }), {
        needsApproval: () => true,
        shown: (a) => {
          const old = has(a.answers ?? ''), from = boxes.find((b) => b.id === old.connectionId) ?? pick(a);
          return { from: from.account, to: a.to, subject: a.subject, body: a.body, ...(old.subject !== undefined && { answers: `${String(old.subject)}, ${String(old.from)}` }) };
        },
        execute: (a) => told(async () => {
          if (run.state.emails >= MAX_MAILS_SENT) throw new ToolError(`One run may send at most ${MAX_MAILS_SENT} mails.`);
          const old = answered(a.answers);
          await desk.sendMail(old?.connectionId ?? pick(a).id, { to: a.to, subject: a.subject, body: a.body }, old);
          run.state.emails++;
          return 'Sent.';
        }),
      }),
    );
  }
  return tools;
}
