'use client';
import { visitorContactSchema, type PublicAgent, type VisitorLine, type VisitorReply } from '@omniai/shared';
import { ArrowUp, Phone, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Mark } from '@/components/logo';
import { Button, ErrorNote, Field } from '@/components/ui';
import { AVATARS } from '@/features/agents/avatar';
import { api, ApiError } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';
import { inkOn } from './color';

/** Where the visitor came from. Only the name of the website, which is all that the browser tells us. */
const from = () => { try { return document.referrer ? new URL(document.referrer).hostname : ''; } catch { return ''; } };
// Browsers may forbid storage inside a frame. Then the chat simply starts anew next time.
const kept = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* fine without */ } };

/** Not crypto.randomUUID: browsers take it away inside websites without https, and some shops still have one. */
let made = 0;
const localId = () => `local-${++made}`;

/** Addresses can be tapped. Everything else stays plain text, whatever the model writes. */
function Text({ children }: { children: string }) {
  return children.split(/(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2">{part}</a> : part));
}

function Contact({ agentKey, business, token, onSent }: { agentKey: string; business: string; token: React.RefObject<string | null>; onSent: (token: string) => void }) {
  const t = useTranslations('visitor');
  const form = useApiForm<{ name: string; contact: string; note?: string }, { token: string }>({
    schema: visitorContactSchema.pick({ name: true, contact: true, note: true }), defaultValues: { name: '', contact: '', note: '' },
    submit: (body) => api<{ token: string }>(`/public/agents/${agentKey}/contact`, { method: 'POST', body: { ...body, token: token.current, source: from() } }), onSuccess: (r) => onSent(r.token),
  });
  return (
    <form method="post" noValidate onSubmit={form.onSubmit} aria-label={t('leave')} className="space-y-3 rounded-2xl border bg-panel p-4">
      <p className="text-sm">{t('leaveBody', { business })}</p>
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <Field label={t('name')} autoComplete="name" {...form.field('name')} />
      <Field label={t('contact')} autoComplete="tel" {...form.field('contact')} />
      <Field label={t('note')} {...form.field('note')} />
      <Button type="submit" busy={form.mutation.isPending} className="w-full">{t('sendContact')}</Button>
    </form>
  );
}

/** What customers see, by link or inside the website of the business. No account, and nothing of the workspace but this one agent. */
export function VisitorChat({ id, agent, inWidget }: { id: string; agent: PublicAgent; inWidget: boolean }) {
  const t = useTranslations(), slot = `omniai:visitor:${id}`;
  const token = useRef<string | null>(null), end = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null);
  const [lines, setLines] = useState<(VisitorLine | { id: string; fromVisitor: boolean; text: string })[]>([]);
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null);
  const [contact, setContact] = useState<'closed' | 'open' | 'sent'>('closed'), [gone, setGone] = useState(false);
  const learn = useCallback((value: string) => { token.current = value; keep(slot, value); }, [slot]);

  useEffect(() => {
    token.current = kept(slot);
    if (token.current) void fetch(`/api/v1/public/agents/${id}/messages`, { headers: { 'x-visitor': token.current } }).then((r) => (r.ok ? r.json() : [])).then((old: VisitorLine[]) => setLines((now) => (now.length ? now : old))).catch(() => undefined);
  }, [id, slot]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [lines, busy, contact, error]);

  const send = async (value: string) => {
    const said = value.trim();
    if (!said || busy) return;
    const mine = { id: localId(), fromVisitor: true, text: said };
    setText(''); setError(null); setBusy(true); setLines((l) => [...l, mine]);
    try {
      const r = await api<VisitorReply>(`/public/agents/${id}/messages`, { method: 'POST', body: { text: said, token: token.current, source: from() } });
      learn(r.token);
      setLines((l) => [...l, r.reply ?? { id: localId(), fromVisitor: false, text: t('visitor.away') }]);
      if (r.needsPerson && agent.askContact) setContact((c) => (c === 'sent' ? c : 'open'));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'NOT_FOUND') setGone(true);
      setError(e); setLines((l) => l.filter((x) => x !== mine)); setText((now) => now || said);
    } finally { setBusy(false); }
  };
  const Icon = AVATARS[agent.avatar] ?? AVATARS.bot, ink = inkOn(agent.color);
  // The colour of the business takes the place of our yellow, on this page only.
  const colors = { '--fill': agent.color, '--fill-hover': `color-mix(in srgb, ${agent.color} 88%, ${ink})`, '--on-fill': ink, '--accent': 'var(--ink)', '--scroll': 'var(--muted)' } as CSSProperties;
  const bubble = 'w-fit max-w-[85%] whitespace-pre-wrap rounded-3xl px-4 py-2.5 [overflow-wrap:anywhere]';
  return (
    <main style={colors} className="flex h-dvh flex-col bg-bg text-ink">
      <header className="flex shrink-0 items-center gap-3 bg-fill px-4 py-3 text-on-fill sm:px-6">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-on-fill text-fill"><Icon className="size-6" strokeWidth={1.9} /></span>
        <div className="min-w-0 flex-1"><h1 className="truncate text-lg font-bold leading-tight">{agent.name}</h1><p className="truncate text-sm">{agent.business}</p></div>
        {inWidget && <button type="button" aria-label={t('visitor.close')} title={t('visitor.close')} onClick={() => parent.postMessage('omniai:close', '*')} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-on-fill/10 focus-visible:outline-on-fill"><X aria-hidden className="size-5" /></button>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl space-y-3 px-4 py-5 sm:px-6">
          <div role="log" aria-label={t('visitor.messages')} className="space-y-3">
            <p className={cn(bubble, 'rounded-bl-lg bg-raised')}>{agent.greeting || t('visitor.hello')}</p>
            {lines.map((l) => <p key={l.id} className={cn(bubble, l.fromVisitor ? 'ml-auto rounded-br-lg bg-fill text-on-fill' : 'rounded-bl-lg bg-raised')}>{l.fromVisitor && <span className="sr-only">{t('visitor.you')}: </span>}<Text>{l.text}</Text></p>)}
            {busy && <p className={cn(bubble, 'flex gap-1.5 rounded-bl-lg bg-raised py-4')}><span className="sr-only">{t('visitor.typing', { name: agent.name })}</span>{[0, 150, 300].map((d) => <span key={d} aria-hidden style={{ animationDelay: `${d}ms` }} className="size-2 rounded-full bg-muted motion-safe:animate-bounce" />)}</p>}
          </div>
          {!lines.length && !busy && agent.suggestions.length > 0 && <ul className="flex flex-wrap gap-2 pt-1">{agent.suggestions.map((s) => <li key={s}><button type="button" onClick={() => void send(s)} className="min-h-11 rounded-2xl border border-muted/50 px-4 py-2 text-left text-sm font-medium hover:bg-panel">{s}</button></li>)}</ul>}
          {!!error && <ErrorNote error={error} />}
          {contact === 'open' && !gone && <Contact agentKey={id} business={agent.business} token={token} onSent={(value) => { learn(value); setContact('sent'); }} />}
          {contact === 'sent' && <p role="status" className="rounded-2xl border bg-panel p-4 text-sm font-medium">{t('visitor.thanks', { business: agent.business })}</p>}
          <div ref={end} />
        </div>
      </div>
      <div className="shrink-0 border-t">
        <div className="mx-auto max-w-2xl px-3 pb-2 pt-3 sm:px-6">
          <form onSubmit={(e) => { e.preventDefault(); void send(text); }} className="flex items-end gap-2">
            <textarea
              ref={box} rows={1} value={text} maxLength={1000} disabled={gone} aria-label={t('visitor.write')} placeholder={t('visitor.write')} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || matchMedia('(pointer: coarse)').matches) return; e.preventDefault(); void send(text); }}
              className="max-h-32 min-h-11 w-full resize-none rounded-2xl border border-muted/60 bg-bg px-4 py-2.5 text-base outline-offset-0 [field-sizing:content] placeholder:text-muted"
            />
            {agent.askContact && contact === 'closed' && <Button variant="secondary" size="icon" aria-label={t('visitor.leave')} title={t('visitor.leave')} disabled={gone} onClick={() => setContact('open')}><Phone /></Button>}
            <Button type="submit" size="icon" aria-label={t('visitor.send')} disabled={!text.trim() || busy || gone}><ArrowUp className="size-5!" /></Button>
          </form>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted">
            <p className="min-w-0 flex-1 basis-52">{t.rich('visitor.notice', { business: agent.business, privacy: (c) => <a href="/privacy" target="_blank" className="underline underline-offset-2">{c}</a> })}</p>
            <a href="/" target="_blank" className="flex min-h-8 items-center gap-1.5 font-medium hover:text-ink"><Mark solid className="size-4" />{t('visitor.made')}</a>
          </div>
        </div>
      </div>
    </main>
  );
}
