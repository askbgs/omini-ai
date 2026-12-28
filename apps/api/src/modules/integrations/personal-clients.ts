import { addDays, fromWall, toWall, type AccountPurpose, type EventInput } from '@omniai/shared';
import { htmlToText } from '@omniai/shared/server';
import ICAL from 'ical.js';
import { auth, googleRefusal, IntegrationError, json, type Google } from './clients.js';

/** An event as every calendar reports it. Whole days are plain dates, and `ends` is then the last day itself. */
export interface FoundEvent { id: string; title: string; allDay: boolean; starts: string; ends: string; location: string; notes: string }
export type NewEvent = Omit<EventInput, 'connectionId'>;
export interface CalendarAdapter {
  list(from: Date, to: Date): Promise<FoundEvent[]>;
  /** Left out where a calendar can only be read. */
  create?(e: NewEvent, timezone: string): Promise<string>;
  change?(id: string, e: NewEvent, timezone: string): Promise<void>;
  remove?(id: string): Promise<void>;
}
export interface FoundMail { id: string; from: string; subject: string; date: string; excerpt: string; unread: boolean }
export interface FullMail extends FoundMail { to: string; body: string; /** Where an answer goes. */ replyTo: string; messageId: string; threadId: string }
export interface MailSearch { query: string; unread: boolean; days: number }
export interface MailAdapter {
  search(q: MailSearch): Promise<FoundMail[]>;
  read(id: string): Promise<FullMail>;
  send(m: { to: string; subject: string; body: string }, answers?: FullMail): Promise<void>;
}
const MAILS = 12;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
/** An event that is not there any more is an answer, not an outage. */
const eventRefusal = (other: typeof googleRefusal): typeof googleRefusal => (status, body) => (status === 404 || status === 410 ? new IntegrationError('EVENT_GONE') : other(status, body));
const bareAddress = (v: string) => (/<([^<>\s]+@[^<>\s]+)>/.exec(v)?.[1] ?? /[^\s<>,;"]+@[^\s<>,;"]+/.exec(v)?.[0] ?? '').toLowerCase();

// --- Google ---

type GoogleTime = { date?: string; dateTime?: string };
export function googleCalendar(token: string, test?: string): CalendarAdapter {
  const base = test ? `${test}/google/calendar/events` : 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
  const refuse = eventRefusal(googleRefusal);
  const body = (e: NewEvent, timeZone: string) => JSON.stringify({
    summary: e.title, location: e.location, description: e.notes,
    // The other kind of time is cleared, or a change between whole day and hours would be refused.
    start: e.allDay ? { date: e.starts.slice(0, 10), dateTime: null } : { dateTime: `${e.starts}:00`, timeZone, date: null }, end: e.allDay ? { date: addDays(e.ends.slice(0, 10), 1), dateTime: null } : { dateTime: `${e.ends}:00`, timeZone, date: null },
  });
  return {
    async list(from, to) {
      const items: Record<string, unknown>[] = [];
      let page = '';
      for (let i = 0; i < 4; i++) {
        const r = await json(`${base}?${new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250', ...(page && { pageToken: page }) })}`, { headers: auth(token) }, refuse);
        items.push(...((r.items as Record<string, unknown>[] | undefined) ?? []));
        page = str(r.nextPageToken);
        if (!page) break;
      }
      return items.filter((e) => e.status !== 'cancelled').flatMap((e) => {
        const start = e.start as GoogleTime | undefined, end = e.end as GoogleTime | undefined;
        const allDay = !!start?.date;
        if (!(start?.date ?? start?.dateTime) || !(end?.date ?? end?.dateTime)) return [];
        return [{ id: str(e.id), title: str(e.summary) || '—', allDay, starts: allDay ? start!.date! : new Date(start!.dateTime!).toISOString(), ends: allDay ? addDays(end!.date!, -1) : new Date(end!.dateTime!).toISOString(), location: str(e.location), notes: htmlToText(str(e.description)).slice(0, 2000) }];
      });
    },
    create: async (e, tz) => str((await json(base, { method: 'POST', headers: auth(token, true), body: body(e, tz) }, refuse)).id),
    change: async (id, e, tz) => void (await json(`${base}/${encodeURIComponent(id)}`, { method: 'PATCH', headers: auth(token, true), body: body(e, tz) }, refuse)),
    remove: async (id) => void (await json(`${base}/${encodeURIComponent(id)}`, { method: 'DELETE', headers: auth(token) }, refuse)),
  };
}

interface GmailPart { mimeType?: string; filename?: string; body?: { data?: string }; parts?: GmailPart[]; headers?: { name: string; value: string }[] }
const partText = (p: GmailPart, type: string): string => (p.filename ? '' : p.mimeType === type && p.body?.data ? Buffer.from(p.body.data, 'base64url').toString('utf8') : (p.parts ?? []).map((x) => partText(x, type)).filter(Boolean).join('\n'));
export function gmail(google: Google, token: string, test?: string): MailAdapter {
  const base = test ? `${test}/google/messages` : 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
  const refuse = eventRefusal(googleRefusal);
  const found = (m: Record<string, unknown>): FullMail => {
    const payload = (m.payload ?? {}) as GmailPart, header = (n: string) => payload.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? '';
    return {
      id: str(m.id), from: header('from'), to: header('to'), subject: header('subject'), date: new Date(Number(m.internalDate) || 0).toISOString(), excerpt: htmlToText(str(m.snippet)), unread: ((m.labelIds as string[] | undefined) ?? []).includes('UNREAD'),
      body: partText(payload, 'text/plain') || htmlToText(partText(payload, 'text/html')), replyTo: bareAddress(header('reply-to')) || bareAddress(header('from')), messageId: header('message-id'), threadId: str(m.threadId),
    };
  };
  return {
    async search(q) {
      const list = await json(`${base}?${new URLSearchParams({ q: `in:inbox newer_than:${q.days}d${q.unread ? ' is:unread' : ''} ${q.query}`.trim(), maxResults: String(MAILS) })}`, { headers: auth(token) }, refuse);
      return Promise.all(((list.messages as { id: string }[] | undefined) ?? []).map(async ({ id }) => found(await json(`${base}/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`, { headers: auth(token) }, refuse))));
    },
    read: async (id) => found(await json(`${base}/${encodeURIComponent(id)}?format=full`, { headers: auth(token) }, refuse)),
    send: async (m, answers) => void (await google.mail(token, { ...m, ...(answers && { threadId: answers.threadId, replyTo: answers.messageId.replace(/[\r\n]/g, '') }) })),
  };
}

// --- Microsoft ---

export interface MicrosoftApp { clientId: string; clientSecret: string }
const MS_SCOPES: Record<AccountPurpose, string[]> = { CALENDAR: ['Calendars.ReadWrite'], EMAIL: ['Mail.Read', 'Mail.Send'] };
const msRefusal: typeof googleRefusal = (status, body) => {
  const e = body.error as { code?: string; message?: string } | string | undefined;
  const said = typeof e === 'string' ? str(body.error_description) || e : (e?.message ?? '');
  if (e === 'invalid_grant' || e === 'invalid_client' || status === 401) return new IntegrationError('CONNECTION_KEY', said);
  if (status === 403) return new IntegrationError('CONNECTION_PERMISSION', said);
  return new IntegrationError(status === 429 || status >= 500 ? 'CONNECTION_UNREACHABLE' : 'CONNECTION_REFUSED', said, status === 429);
};

export class Microsoft {
  private readonly login: string;
  readonly graph: string;
  constructor(test?: string) {
    this.login = test ? `${test}/microsoft/oauth` : 'https://login.microsoftonline.com/common/oauth2/v2.0';
    this.graph = test ? `${test}/microsoft/graph` : 'https://graph.microsoft.com/v1.0';
  }
  private scope(purpose: AccountPurpose) { return ['offline_access', 'User.Read', ...MS_SCOPES[purpose]].join(' '); }
  consentUrl(app: MicrosoftApp, o: { redirect: string; state: string; challenge: string; purpose: AccountPurpose }) {
    const url = new URL(`${this.login}/authorize`);
    url.search = new URLSearchParams({ client_id: app.clientId, response_type: 'code', response_mode: 'query', redirect_uri: o.redirect, scope: this.scope(o.purpose), state: o.state, prompt: 'select_account', code_challenge: o.challenge, code_challenge_method: 'S256' }).toString();
    return url.href;
  }
  private async token(app: MicrosoftApp, values: Record<string, string>) {
    const t = await json(`${this.login}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, ...values }).toString() }, msRefusal);
    return { accessToken: str(t.access_token), refreshToken: str(t.refresh_token), scope: str(t.scope), expiresAt: Date.now() + Number(t.expires_in ?? 3600) * 1000 };
  }
  async exchange(app: MicrosoftApp, purpose: AccountPurpose, code: string, redirect: string, verifier: string) {
    const t = await this.token(app, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier, scope: this.scope(purpose) });
    if (!t.refreshToken) throw new IntegrationError('CONNECTION_KEY', 'no lasting permission was given');
    // Some answers write a permission with its full address in front.
    const granted = t.scope.toLowerCase().split(' ').map((s) => s.split('/').at(-1));
    if (MS_SCOPES[purpose].some((s) => !granted.includes(s.toLowerCase()))) throw new IntegrationError('CONNECTION_PERMISSION');
    return t;
  }
  refresh(app: MicrosoftApp, purpose: AccountPurpose, refreshToken: string) { return this.token(app, { grant_type: 'refresh_token', refresh_token: refreshToken, scope: this.scope(purpose) }); }
  async email(token: string) { const me = await json(`${this.graph}/me`, { headers: auth(token) }, msRefusal); return str(me.mail) || str(me.userPrincipalName); }

  calendar(token: string): CalendarAdapter {
    const base = `${this.graph}/me`, refuse = eventRefusal(msRefusal);
    // Times travel in UTC, so no list of zone names has to match.
    const utc = (wall: string, tz: string) => ({ dateTime: fromWall(wall, tz).toISOString().slice(0, 19), timeZone: 'UTC' });
    const body = (e: NewEvent, tz: string) => JSON.stringify({
      subject: e.title, location: { displayName: e.location }, body: { contentType: 'text', content: e.notes }, isAllDay: e.allDay,
      start: e.allDay ? { dateTime: `${e.starts.slice(0, 10)}T00:00:00`, timeZone: 'UTC' } : utc(e.starts, tz), end: e.allDay ? { dateTime: `${addDays(e.ends.slice(0, 10), 1)}T00:00:00`, timeZone: 'UTC' } : utc(e.ends, tz),
    });
    return {
      async list(from, to) {
        const r = await json(`${base}/calendarView?${new URLSearchParams({ startDateTime: from.toISOString(), endDateTime: to.toISOString(), $top: '500', $orderby: 'start/dateTime', $select: 'id,subject,start,end,isAllDay,isCancelled,location,bodyPreview' })}`, { headers: { ...auth(token), prefer: 'outlook.timezone="UTC"' } }, refuse);
        return ((r.value as Record<string, unknown>[] | undefined) ?? []).filter((e) => !e.isCancelled).map((e) => {
          const at = (t: unknown) => str((t as { dateTime?: string } | undefined)?.dateTime).slice(0, 19), allDay = e.isAllDay === true;
          return { id: str(e.id), title: str(e.subject) || '—', allDay, starts: allDay ? at(e.start).slice(0, 10) : `${at(e.start)}.000Z`, ends: allDay ? addDays(at(e.end).slice(0, 10), -1) : `${at(e.end)}.000Z`, location: str((e.location as { displayName?: string } | undefined)?.displayName), notes: str(e.bodyPreview) };
        });
      },
      create: async (e, tz) => str((await json(`${base}/events`, { method: 'POST', headers: auth(token, true), body: body(e, tz) }, refuse)).id),
      change: async (id, e, tz) => void (await json(`${base}/events/${encodeURIComponent(id)}`, { method: 'PATCH', headers: auth(token, true), body: body(e, tz) }, refuse)),
      remove: async (id) => void (await json(`${base}/events/${encodeURIComponent(id)}`, { method: 'DELETE', headers: auth(token) }, refuse)),
    };
  }

  mail(token: string): MailAdapter {
    const base = `${this.graph}/me`, refuse = eventRefusal(msRefusal);
    type Person = { emailAddress?: { name?: string; address?: string } } | undefined;
    const person = (p: Person) => { const e = p?.emailAddress; return e?.address ? (e.name && e.name !== e.address ? `${e.name} <${e.address}>` : e.address) : ''; };
    const found = (m: Record<string, unknown>): FullMail => ({
      id: str(m.id), from: person(m.from as Person), to: ((m.toRecipients as Person[] | undefined) ?? []).map(person).join(', '), subject: str(m.subject), date: str(m.receivedDateTime), excerpt: str(m.bodyPreview), unread: m.isRead === false,
      body: str((m.body as { content?: string } | undefined)?.content), replyTo: bareAddress(person((m.replyTo as Person[] | undefined)?.[0])) || bareAddress(person(m.from as Person)), messageId: '', threadId: '',
    });
    const fields = 'id,subject,from,receivedDateTime,bodyPreview,isRead';
    return {
      async search({ query, unread, days }) {
        const since = new Date(Date.now() - days * 86_400_000).toISOString();
        // Graph cannot combine a search with a filter or an order, so the rest is sorted out here.
        const q: Record<string, string> = query ? { $search: `"${query.replace(/["\\]/g, ' ')}"`, $top: '50' } : { $filter: `receivedDateTime ge ${since}${unread ? ' and isRead eq false' : ''}`, $orderby: 'receivedDateTime desc', $top: String(MAILS) };
        const r = await json(`${base}/${query ? '' : 'mailFolders/inbox/'}messages?${new URLSearchParams({ ...q, $select: fields })}`, { headers: auth(token) }, refuse);
        return ((r.value as Record<string, unknown>[] | undefined) ?? []).map(found).filter((m) => m.date >= since && (!unread || m.unread)).slice(0, MAILS);
      },
      read: async (id) => found(await json(`${base}/messages/${encodeURIComponent(id)}?$select=${fields},body,toRecipients,replyTo`, { headers: { ...auth(token), prefer: 'outlook.body-content-type="text"' } }, refuse)),
      async send(m, answers) {
        const to = [{ emailAddress: { address: m.to } }];
        if (answers) await json(`${base}/messages/${encodeURIComponent(answers.id)}/reply`, { method: 'POST', headers: auth(token, true), body: JSON.stringify({ message: { toRecipients: to }, comment: m.body }) }, refuse);
        else await json(`${base}/sendMail`, { method: 'POST', headers: auth(token, true), body: JSON.stringify({ message: { subject: m.subject, body: { contentType: 'Text', content: m.body }, toRecipients: to } }) }, refuse);
      },
    };
  }
}

// --- Calendar links ---

const MAX_EVENTS = 1000;
/** Reads an iCalendar file, repeats and exceptions included. */
export function eventsInFile(file: string, from: Date, to: Date, timezone: string): FoundEvent[] {
  let root: InstanceType<typeof ICAL.Component>;
  try { root = new ICAL.Component(ICAL.parse(file) as unknown as unknown[]); } catch { throw new IntegrationError('CALENDAR_UNREADABLE'); }
  if (root.name !== 'vcalendar') throw new IntegrationError('CALENDAR_UNREADABLE');
  const zones = new Map(root.getAllSubcomponents('vtimezone').map((z) => [String(z.getFirstPropertyValue('tzid')), new ICAL.Timezone(z)]));
  type T = InstanceType<typeof ICAL.Time>;
  /** The moment, with the file's own rules for the zone, the system's when the file has none, and the person's clock for times without a zone. */
  const moment = (t: T, tzid: string | undefined): Date => {
    const zone = tzid ? zones.get(tzid) : undefined;
    if (t.zone === ICAL.Timezone.utcTimezone) return t.toJSDate();
    if (zone) { const c = t.clone(); c.zone = zone; return new Date(c.toUnixTime() * 1000); }
    const wall = `${String(t.year)}-${pad(t.month)}-${pad(t.day)}T${pad(t.hour)}:${pad(t.minute)}`;
    try { return fromWall(wall, tzid ?? timezone); } catch { return fromWall(wall, timezone); }
  };
  const day = (t: T) => `${String(t.year)}-${pad(t.month)}-${pad(t.day)}`;
  const out: FoundEvent[] = [], all = root.getAllSubcomponents('vevent');
  const tzid = (c: (typeof all)[number], name: string) => { const v = c.getFirstProperty(name)?.getParameter('tzid'); return typeof v === 'string' ? v : undefined; };
  const add = (e: InstanceType<typeof ICAL.Event>, start: T, end: T) => {
    const zone = tzid(e.component, 'dtstart');
    if (start.isDate) {
      const last = addDays(day(end), -1), first = day(start), ends = last < first ? first : last;
      if (first < toWall(to, timezone).slice(0, 10) && ends >= toWall(from, timezone).slice(0, 10)) out.push(found(e, true, first, ends));
      return;
    }
    const s = moment(start, zone), n = moment(end, tzid(e.component, 'dtend') ?? zone);
    if (s < to && (n > from || (n.getTime() === s.getTime() && s >= from))) out.push(found(e, false, s.toISOString(), n.toISOString()));
  };
  const found = (e: InstanceType<typeof ICAL.Event>, allDay: boolean, starts: string, ends: string): FoundEvent => ({ id: `${e.uid}/${starts}`, title: e.summary || '—', allDay, starts, ends, location: e.location || '', notes: (e.description || '').slice(0, 2000) });
  const changed = all.filter((c) => c.hasProperty('recurrence-id'));
  for (const c of all) {
    if (c.hasProperty('recurrence-id') || !c.hasProperty('dtstart') || c.getFirstPropertyValue('status') === 'CANCELLED') continue;
    const event = new ICAL.Event(c);
    for (const x of changed) if (x.getFirstPropertyValue('uid') === event.uid) event.relateException(x);
    if (!event.isRecurring()) { add(event, event.startDate, event.endDate); continue; }
    const rounds = event.iterator();
    // An endless daily event from long ago is walked through quickly, but not for ever.
    for (let i = 0; i < 20_000 && out.length < MAX_EVENTS; i++) {
      const next = rounds.next() as T | undefined;
      if (!next || next.toJSDate().getTime() > to.getTime() + 2 * 86_400_000) break;
      if (next.toJSDate().getTime() < from.getTime() - 62 * 86_400_000) continue;
      const o = event.getOccurrenceDetails(next);
      if (o.item.component.getFirstPropertyValue('status') !== 'CANCELLED') add(o.item, o.startDate, o.endDate);
    }
  }
  return out;
}
const pad = (n: number) => String(n).padStart(2, '0');
