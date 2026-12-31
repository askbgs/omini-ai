import { z } from 'zod';
import type { ErrorCode, Locale, RunStatus } from './domain.js';
import { nextTime, zoned } from './workflows.js';

/** The personal assistant. Everything here belongs to one person inside one workspace. */
export const MEMORY_KINDS = ['PREFERENCE', 'WORK', 'PROJECT', 'FACT', 'SUMMARY'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export const PRIORITIES = ['LOW', 'NORMAL', 'HIGH'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const REPEATS = ['NONE', 'DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY'] as const;
export type Repeat = (typeof REPEATS)[number];
export const ACCOUNT_PURPOSES = ['CALENDAR', 'EMAIL'] as const;
export type AccountPurpose = (typeof ACCOUNT_PURPOSES)[number];
export type AccountKind = 'GOOGLE' | 'MICROSOFT' | 'ICS';
export const MAX_PERSONAL_MEMORIES = 100;
export const MAX_ROUTINES = 20;
/** Two minutes of speech, in whatever format the browser records. */
export const MAX_SPEECH_BYTES = 6 * 1024 * 1024;
export const MAX_SPEECH_SECONDS = 120;

const text = (max: number) => z.string().trim().min(1, 'required').max(max, 'tooLong');
const isZone = (v: string) => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } };
export const timezoneSchema = z.string().max(60).refine(isZone, 'invalid');
const realDay = (v: string) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; };
export const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid').refine(realDay, 'invalid');
/** A time as a clock on the person's wall shows it, without a zone. */
export const wallTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, 'invalid').refine((v) => realDay(v.slice(0, 10)), 'invalid');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'invalid');

export const assistantSettingsSchema = z.object({
  timezone: timezoneSchema, language: z.enum(['auto', 'en', 'ta', 'si']), about: z.string().trim().max(4000, 'tooLong'), /** Null: the platform's default model. */ modelId: z.uuid().nullable(),
  web: z.boolean(), knowledgeBaseIds: z.array(z.uuid()).max(10), maxCredits: z.coerce.number({ error: 'invalid' }).int('invalid').min(1, 'invalid').max(1000, 'invalid'), remindByEmail: z.boolean(),
}).partial();
export const assistantRunSchema = z.object({ input: text(20_000), threadId: z.uuid().optional() });

const taskFields = { title: text(300), notes: z.string().trim().max(5000, 'tooLong'), dueOn: daySchema.nullable(), priority: z.enum(PRIORITIES), project: z.string().trim().max(80, 'tooLong') };
export const personalTaskSchema = z.object({ title: taskFields.title, notes: taskFields.notes.default(''), dueOn: taskFields.dueOn.default(null), priority: taskFields.priority.default('NORMAL'), project: taskFields.project.default('') });
export const personalTaskUpdateSchema = z.object({ ...taskFields, done: z.boolean() }).partial();
export const personalTaskListSchema = z.object({ view: z.enum(['open', 'done']).default('open') });

export const reminderSchema = z.object({ text: text(300), at: wallTimeSchema, repeat: z.enum(REPEATS).default('NONE'), taskId: z.uuid().optional() });
export const reminderUpdateSchema = z.object({ text: text(300), at: wallTimeSchema, repeat: z.enum(REPEATS) }).partial();

export const personalMemorySchema = z.object({ kind: z.enum(MEMORY_KINDS).default('FACT'), content: text(1000) });
export const personalMemoryUpdateSchema = z.object({ kind: z.enum(MEMORY_KINDS), content: text(1000) }).partial();

export const routineScheduleSchema = z.object({ every: z.enum(['day', 'week', 'month']), time, weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]), day: z.number().int().min(1).max(31).default(1) })
  .refine((s) => s.every !== 'week' || s.weekdays.length, { path: ['weekdays'], message: 'required' });
export type RoutineSchedule = z.output<typeof routineScheduleSchema>;
export const routineSchema = z.object({ name: text(80), instructions: text(4000), schedule: routineScheduleSchema, byEmail: z.boolean().default(false), isActive: z.boolean().default(true) });
export const routineUpdateSchema = z.object({ name: text(80), instructions: text(4000), schedule: routineScheduleSchema, byEmail: z.boolean(), isActive: z.boolean() }).partial();

export const accountStartSchema = z.object({ kind: z.enum(['GOOGLE', 'MICROSOFT']), purpose: z.enum(ACCOUNT_PURPOSES) });
export const calendarLinkSchema = z.object({ name: text(80), url: z.string().trim().max(2000, 'tooLong').transform((v) => v.replace(/^webcals?:\/\//i, 'https://')).pipe(z.url({ protocol: /^https?$/, error: 'url' })) });
export const eventRangeSchema = z.object({ from: daySchema, days: z.coerce.number().int().min(1).max(62).default(14) });
export const eventSchema = z.object({
  connectionId: z.uuid(), title: text(300), allDay: z.boolean().default(false), starts: wallTimeSchema, ends: wallTimeSchema, location: z.string().trim().max(300, 'tooLong').default(''), notes: z.string().trim().max(4000, 'tooLong').default(''),
}).refine((e) => (e.allDay ? e.ends.slice(0, 10) >= e.starts.slice(0, 10) : e.ends > e.starts), { path: ['ends'], message: 'invalid' });
export type EventInput = z.output<typeof eventSchema>;
export const microsoftAppSchema = z.object({ clientId: z.string().trim().toLowerCase().pipe(z.guid('microsoftClientId')), clientSecret: z.string().trim().min(10, 'required').max(300) });
export const speechModelSchema = z.object({ model: z.string().trim().min(1, 'required').max(200) });

export interface AssistantOverview {
  agentId: string; settings: { timezone: string; language: 'auto' | Locale; about: string; modelId: string | null; web: boolean; knowledgeBaseIds: string[]; maxCredits: number; remindByEmail: boolean };
  modelProblem: 'MODEL_UNAVAILABLE' | 'MODEL_NO_TOOLS' | 'AI_NOT_CONFIGURED' | null; documentsBaseId: string | null; emailEnabled: boolean;
}
export interface PersonalTaskItem { id: string; title: string; notes: string; dueOn: string | null; priority: Priority; project: string; doneAt: string | null; createdAt: string }
export interface ReminderItem { id: string; text: string; /** The moment, and the same moment on the person's wall clock. */ remindAt: string; at: string; repeat: Repeat; taskId: string | null; isActive: boolean; lastSentAt: string | null }
export interface PersonalMemoryItem { id: string; kind: MemoryKind; content: string; updatedAt: string }
export interface RoutineRun { id: string; threadId: string; status: RunStatus; errorCode: ErrorCode | null; credits: number; createdAt: string }
export interface RoutineItem { id: string; name: string; instructions: string; schedule: RoutineSchedule; byEmail: boolean; isActive: boolean; nextRunAt: string | null; errorCode: ErrorCode | null; runs: RoutineRun[] }
export interface PersonalAccountItem { id: string; purpose: AccountPurpose; kind: AccountKind; name: string; account: string; errorCode: ErrorCode | null; /** False for a calendar link, which can only be read. */ canWrite: boolean; createdAt: string }
export interface PersonalAccounts { accounts: PersonalAccountItem[]; googleReady: boolean; microsoftReady: boolean; encryptionReady: boolean }
export interface CalendarEvent { id: string; connectionId: string; calendar: string; title: string; allDay: boolean; /** Whole days are plain dates, and the end is the last day itself. */ starts: string; ends: string; location: string; notes: string; canWrite: boolean }
export interface CalendarEvents { events: CalendarEvent[]; /** Calendars that could not be read just now. */ problems: { name: string; errorCode: ErrorCode }[] }
export interface AdminMicrosoftOverview { clientId: string | null; hint: string | null; redirectUrl: string; encryptionReady: boolean }
export interface AdminSpeech { model: string; models: { externalId: string; name: string; /** Runs on our own server: no recording leaves it, and it costs nothing. */ own?: true }[] }

// --- Time ---

export const fromWall = (wall: string, timezone: string): Date => { const [y, m, d] = wall.slice(0, 10).split('-').map(Number) as [number, number, number]; return zoned(y, m, d, wall.slice(11, 16) || '00:00', timezone); };
/** 2026-12-28T09:30, as a clock there shows it. */
export const toWall = (at: Date, timezone: string): string => new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at).replace(' ', 'T');
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const nextRoutine = (s: RoutineSchedule, timezone: string, from: Date): Date => nextTime({ every: s.every, minutes: 60, time: s.time, weekdays: s.weekdays, day: s.day, timezone }, from);
/** When a repeating reminder rings next. `anchorDay` keeps a reminder for the 31st on the last day of short months, and on the 31st again afterwards. */
export function nextReminder(r: { remindAt: Date; repeat: Repeat; anchorDay: number }, timezone: string, now: Date): Date | null {
  if (r.repeat === 'NONE') return null;
  const wall = toWall(r.remindAt, timezone), weekday = (new Date(`${wall.slice(0, 10)}T00:00:00Z`).getUTCDay() + 6) % 7;
  const every = { DAILY: 'day', WEEKDAYS: 'week', WEEKLY: 'week', MONTHLY: 'month' } as const;
  return nextRoutine({ every: every[r.repeat], time: wall.slice(11), weekdays: r.repeat === 'WEEKDAYS' ? [0, 1, 2, 3, 4] : [weekday], day: r.anchorDay }, timezone, now);
}
