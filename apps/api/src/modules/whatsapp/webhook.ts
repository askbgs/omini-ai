import { z } from 'zod';

/** Only what is used. Meta adds fields all the time, so everything unknown is let through and ignored. */
const id = z.string().max(200);
const media = z.looseObject({ id, mime_type: z.string().nullish(), caption: z.string().nullish(), filename: z.string().nullish() });
const messageSchema = z.looseObject({
  // Someone with a WhatsApp username can hide the number. Then only the user id comes.
  from: z.string().regex(/^\d{5,20}$/).nullish(), from_user_id: id.nullish(), id, timestamp: z.coerce.number(), type: z.string(), group_id: z.string().nullish(),
  text: z.object({ body: z.string() }).nullish(), image: media.nullish(), audio: media.nullish(), video: media.nullish(), document: media.nullish(), sticker: media.nullish(),
  button: z.object({ text: z.string() }).nullish(), interactive: z.looseObject({ button_reply: z.object({ title: z.string() }).nullish(), list_reply: z.object({ title: z.string() }).nullish() }).nullish(),
  location: z.looseObject({ latitude: z.number(), longitude: z.number(), name: z.string().nullish(), address: z.string().nullish() }).nullish(), reaction: z.looseObject({ emoji: z.string().nullish() }).nullish(),
  system: z.looseObject({ type: z.string().nullish(), wa_id: z.string().nullish() }).nullish(),
});
const contactSchema = z.looseObject({ profile: z.looseObject({ name: z.string().nullish(), username: z.string().nullish() }).nullish(), wa_id: z.string().nullish(), user_id: id.nullish() });
const statusSchema = z.looseObject({ id, status: z.string(), pricing: z.looseObject({ billable: z.boolean().nullish() }).nullish(), errors: z.array(z.looseObject({ code: z.number(), title: z.string().nullish(), error_data: z.looseObject({ details: z.string().nullish() }).nullish() })).nullish() });
/** One entry Meta changes the shape of must not take the others down with it. */
const lenient = <S extends z.ZodType>(schema: S) => z.array(z.unknown()).nullish().transform((all) => (all ?? []).flatMap((x) => { const r = schema.safeParse(x); return r.success ? [r.data] : []; }));

export const messagesValue = z.looseObject({ metadata: z.object({ phone_number_id: id, display_phone_number: z.string().default('') }), contacts: lenient(contactSchema), messages: lenient(messageSchema), statuses: lenient(statusSchema) });
export const templateStatusValue = z.looseObject({ event: z.string(), message_template_id: z.union([z.string(), z.number()]).transform(String), reason: z.string().nullish() });
export const userIdValue = z.looseObject({ user_id_update: lenient(z.looseObject({ user_id: z.object({ previous: id, current: id }) })) });
export const webhookBody = z.looseObject({ object: z.literal('whatsapp_business_account'), entry: z.array(z.looseObject({ id, changes: z.array(z.looseObject({ field: z.string(), value: z.unknown() })).default([]) })) });
export type IncomingMessage = z.output<typeof messageSchema>;
export type IncomingContact = z.output<typeof contactSchema>;
export type IncomingStatus = z.output<typeof statusSchema>;

const MEDIA = ['image', 'audio', 'video', 'document', 'sticker'] as const;
export interface Content { kind: string; text: string; media: { id: string; type: string | null; name: string | null } | null; /** Whether it is something to answer. */ answer: boolean }

export function contentOf(m: IncomingMessage): Content {
  for (const kind of MEDIA) if (m.type === kind && m[kind]) return { kind, text: m[kind].caption ?? '', media: { id: m[kind].id, type: m[kind].mime_type ?? null, name: m[kind].filename ?? null }, answer: kind !== 'sticker' };
  if (m.text) return { kind: 'text', text: m.text.body, media: null, answer: true };
  const pressed = m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
  if (pressed) return { kind: 'text', text: pressed, media: null, answer: true };
  if (m.location) return { kind: 'location', text: [m.location.name, m.location.address, `${m.location.latitude}, ${m.location.longitude}`].filter(Boolean).join('\n'), media: null, answer: true };
  if (m.type === 'reaction') return { kind: 'reaction', text: m.reaction?.emoji ?? '', media: null, answer: false };
  if (m.type === 'system') return { kind: 'system', text: '', media: null, answer: false };
  return { kind: 'unsupported', text: '', media: null, answer: false };
}

const STOP = new Set(['stop', 'unsubscribe', 'stop all', 'opt out', 'நிறுத்து', 'நிறுத்தவும்', 'நிறுத்துங்கள்', 'නවත්වන්න', 'නවතන්න']);
const START = new Set(['start', 'unstop', 'தொடங்கு', 'தொடங்கவும்', 'අරඹන්න', 'පටන් ගන්න']);
export const optWord = (text: string): 'STOP' | 'START' | null => { const w = text.trim().toLowerCase().replace(/[.!]+$/, ''); return STOP.has(w) ? 'STOP' : START.has(w) ? 'START' : null; };

export function isOpen(s: { useHours: boolean; timezone: string; hours: ({ open: string; close: string } | null)[] }, now = new Date()): boolean {
  if (!s.useHours) return true;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: s.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  const day = s.hours[['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday!)];
  const time = `${p.hour}:${p.minute}`;
  return !!day && time >= day.open && time < day.close;
}

/** WhatsApp has its own marks: one star for bold, no headings, no link brackets, no tables. */
export const toWhatsApp = (text: string) => text.replace(/^#{1,6}\s+(.+)$/gm, '*$1*').replace(/\*\*(.+?)\*\*/g, '*$1*').replace(/__(.+?)__/g, '_$1_').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_, label: string, url: string) => (label === url ? url : `${label}: ${url}`)).replace(/^\s*[-*]\s+/gm, '• ').trim();
