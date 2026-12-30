'use client';
import { shareSettingsSchema, VISITOR_DAYS, type AgentDetail, type AgentShareState, type ShareSettings, type VisitorChatItem, type VisitorLine } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, Copy, Download, ExternalLink, MessageCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { encode, renderSVG } from 'uqr';
import { Button, Card, CheckRow, ConfirmDialog, Dialog, ErrorNote, Field, PageTitle, Skeleton, TextArea } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { save as saveFile } from '@/lib/download';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

type Share = NonNullable<AgentShareState['share']>;
const GUIDES = ['wordpress', 'shopify', 'wix', 'blogger'] as const, NAMES = { wordpress: 'WordPress', shopify: 'Shopify', wix: 'Wix', blogger: 'Blogger' };

/** Big enough to print: every square of the code becomes 24 dots. */
function saveQr(url: string, name: string) {
  const { data, size } = encode(url, { border: 4 }), canvas = document.createElement('canvas'), dot = 24;
  canvas.width = canvas.height = size * dot;
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height); pen.fillStyle = '#000';
  data.forEach((row, y) => row.forEach((on, x) => { if (on) pen.fillRect(x * dot, y * dot, dot, dot); }));
  canvas.toBlob((b) => b && saveFile(name, b), 'image/png');
}

function useCopy() {
  const toast = useToast();
  return (text: string, done: string) => void navigator.clipboard.writeText(text).then(() => toast(done));
}
function Code({ children }: { children: string }) {
  const t = useTranslations('share'), copy = useCopy();
  return <div className="mt-3 flex flex-wrap items-start gap-2"><code className="min-w-0 flex-1 basis-60 select-all rounded-xl bg-bg p-3 text-sm [overflow-wrap:anywhere]">{children}</code><Button variant="secondary" onClick={() => copy(children, t('codeCopied'))}><Copy />{t('copyCode')}</Button></div>;
}

function LinkCard({ share, name }: { share: Share; name: string }) {
  const t = useTranslations('share'), common = useTranslations('common'), copy = useCopy();
  return (
    <Card title={t('link')}>
      <div className="flex flex-wrap gap-6">
        <div className="min-w-0 flex-1 basis-64">
          <p className="text-sm text-muted">{t('linkBody')}</p>
          <p className="mt-3 select-all rounded-xl bg-bg p-3 text-sm font-medium [overflow-wrap:anywhere]">{share.url}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => copy(share.url, common('copied'))}><Copy />{common('copy')}</Button>
            <Button asChild variant="secondary"><a href={share.url} target="_blank"><ExternalLink />{t('open')}</a></Button>
            <Button asChild variant="secondary"><a href={`https://wa.me/?text=${encodeURIComponent(share.url)}`} target="_blank" rel="noreferrer"><MessageCircle />{t('whatsapp')}</a></Button>
          </div>
        </div>
        <div className="w-40 space-y-2">
          <div role="img" aria-label={t('qrAlt')} className="overflow-hidden rounded-2xl bg-white p-2 [&_svg]:block [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: renderSVG(share.url, { border: 1 }) }} />
          <Button variant="secondary" size="sm" className="w-full" onClick={() => saveQr(share.url, `${name.replace(/[^\p{L}\p{M}\p{N} -]/gu, '').trim() || 'chat'} QR.png`)}><Download />{t('qr')}</Button>
        </div>
      </div>
    </Card>
  );
}

function WebsiteCard({ share, name }: { share: Share; name: string }) {
  const t = useTranslations('share'), title = name.replace(/[&<>"]/g, '');
  return (
    <Card title={t('website')}>
      <p className="text-sm text-muted">{t('websiteBody')}</p>
      <Code>{`<script src="${share.script}" async></script>`}</Code>
      <details className="group mt-5 border-t pt-4">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">{t('where')}<ChevronDown aria-hidden className="size-4 group-open:rotate-180" /></summary>
        <dl className="mt-3 grid gap-x-5 gap-y-3 text-sm sm:grid-cols-[7rem_1fr]">
          {GUIDES.map((g) => <div key={g} className="contents"><dt className="font-semibold">{NAMES[g]}</dt><dd className="text-muted">{t(`guide.${g}`)}</dd></div>)}
          <dt className="font-semibold">{t('otherName')}</dt><dd className="min-w-0 text-muted">{t('guide.other')}<Code>{`<iframe src="${share.url}" title="${title}" style="width:100%;height:640px;border:0"></iframe>`}</Code></dd>
        </dl>
      </details>
    </Card>
  );
}

const list = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);
function Settings({ share, today, onSave, busy, error }: { share: Share; today: number; onSave: (s: ShareSettings) => void; busy: boolean; error: unknown }) {
  const t = useTranslations('share'), common = useTranslations('common'), format = useFormat(), s = share.settings;
  const [v, setV] = useState({ greeting: s.greeting, suggestions: s.suggestions.join('\n'), color: s.color, dailyCredits: String(s.dailyCredits), domains: s.domains.join('\n'), askContact: s.askContact });
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const set = (part: Partial<typeof v>) => setV((now) => ({ ...now, ...part }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = shareSettingsSchema.safeParse({ ...v, suggestions: list(v.suggestions), domains: list(v.domains) });
    setWrong(r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.path[0] === 'dailyCredits' || i.message.length > 20 ? 'invalid' : i.message])));
    if (r.success) { setV((now) => ({ ...now, domains: r.data.domains.join('\n'), suggestions: r.data.suggestions.join('\n') })); onSave(r.data); }
  };
  return (
    <Card title={t('look')}>
      <form onSubmit={submit} noValidate className="space-y-5">
        <TextArea label={t('greeting')} hint={t('greetingHint')} rows={2} maxLength={300} value={v.greeting} onChange={(e) => set({ greeting: e.target.value })} error={wrong.greeting} />
        <TextArea label={t('suggestions')} hint={t('suggestionsHint')} rows={3} value={v.suggestions} onChange={(e) => set({ suggestions: e.target.value })} error={wrong.suggestions} />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t('color')} type="color" value={v.color} onChange={(e) => set({ color: e.target.value })} error={wrong.color} style={{ padding: 4 }} />
          <Field label={t('daily')} inputMode="numeric" value={v.dailyCredits} onChange={(e) => set({ dailyCredits: e.target.value })} error={wrong.dailyCredits} hint={t('dailyHint', { used: format.number(Math.round(today * 10) / 10) })} />
        </div>
        <TextArea label={t('domains')} hint={t('domainsHint')} rows={2} value={v.domains} onChange={(e) => set({ domains: e.target.value })} error={wrong.domains} />
        <CheckRow title={t('ask')} body={t('askHint')} checked={v.askContact} onChange={(e) => set({ askContact: e.target.checked })} className="-mx-3" />
        {!!error && <ErrorNote error={error} />}
        <Button type="submit" busy={busy}>{common('save')}</Button>
      </form>
    </Card>
  );
}

function Chat({ base, chat, close }: { base: string; chat: VisitorChatItem; close: () => void }) {
  const t = useTranslations('share'), format = useFormat(), { org } = useWorkspace(), client = useQueryClient();
  const { data, error } = useOrgQuery<VisitorLine[]>(`${base}/chats/${chat.id}`);
  const [asking, setAsking] = useState(false);
  const change = useMutation({ mutationFn: (what: 'done' | 'delete') => api(`${base}/chats/${chat.id}${what === 'done' ? '/done' : ''}`, { method: what === 'done' ? 'POST' : 'DELETE', org: org.id }), onSuccess: async () => { close(); await client.invalidateQueries({ predicate: (q) => q.queryKey[1] === org.id && String(q.queryKey[2]).startsWith(base) }); } });
  return (
    <div className="space-y-5">
      {(chat.contact || chat.note) && <div className="rounded-2xl bg-raised p-4"><p className="font-semibold">{chat.name}</p>{chat.contact && <p className="mt-0.5"><a href={chat.contact.includes('@') ? `mailto:${chat.contact}` : `tel:${chat.contact.replace(/[^+\d]/g, '')}`} className="font-medium text-accent underline underline-offset-4 [overflow-wrap:anywhere]">{chat.contact}</a></p>}{chat.note && <p className="mt-2 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{chat.note}</p>}</div>}
      {error && <ErrorNote error={error} />}
      {!data && !error && <Skeleton className="h-32" />}
      <ul className="space-y-3 text-sm">{data?.map((m) => <li key={m.id} className={cn('w-fit max-w-[88%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 [overflow-wrap:anywhere]', m.fromVisitor ? 'bg-raised' : 'ml-auto border')}><span className="sr-only">{m.fromVisitor ? t('visitor') : ''} </span>{m.text}<span className="mt-1 block text-xs text-muted">{format.ago(m.at)}</span></li>)}</ul>
      {change.error && <ErrorNote error={change.error} />}
      <div className="flex flex-wrap gap-2 border-t pt-4">{chat.needsPerson && <Button busy={change.isPending} onClick={() => change.mutate('done')}>{t('done')}</Button>}<Button variant="secondary" onClick={() => setAsking(true)}>{t('delete')}</Button></div>
      <ConfirmDialog open={asking} onOpenChange={setAsking} busy={change.isPending} onConfirm={() => change.mutate('delete')} title={t('delete')} body={t('deleteBody')} action={t('delete')} />
    </div>
  );
}

function Chats({ base }: { base: string }) {
  const t = useTranslations('share'), common = useTranslations('common'), format = useFormat();
  const [waiting, setWaiting] = useState(false), [before, setBefore] = useState<string | null>(null), [older, setOlder] = useState<VisitorChatItem[]>([]), [open, setOpen] = useState<VisitorChatItem | null>(null);
  const { data, error, isFetching, refetch } = useOrgQuery<VisitorChatItem[]>(`${base}/chats?${new URLSearchParams({ ...(waiting && { waiting: 'true' }), ...(before && { before }) })}`, { refetchInterval: 30_000 });
  const items = [...older, ...(data ?? [])], name = (c: VisitorChatItem) => c.name ?? t('visitor');
  const source = (c: VisitorChatItem) => (c.source === 'preview' ? t('fromPreview') : c.source || t('fromLink'));
  const only = (w: boolean) => { setWaiting(w); setBefore(null); setOlder([]); };
  return (
    <section>
      <div className="mb-4 flex flex-wrap gap-1">{[false, true].map((w) => <button key={String(w)} type="button" aria-pressed={waiting === w} onClick={() => only(w)} className="min-h-10 rounded-xl px-4 text-sm font-medium text-muted hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink">{t(w ? 'waiting' : 'all')}</button>)}</div>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-40" />}
      {data && !items.length && <p className="max-w-prose text-muted">{t(waiting ? 'noWaiting' : 'noChats')}</p>}
      <ul className="divide-y border-y empty:hidden">
        {items.map((c) => (
          <li key={c.id}><button type="button" onClick={() => setOpen(c)} className="flex w-full flex-wrap items-baseline gap-x-4 gap-y-1 px-1 py-4 text-left hover:bg-panel sm:px-3">
            <span className="font-semibold">{name(c)}</span>{c.needsPerson && <span className="text-sm font-semibold text-accent">{t('waiting')}</span>}<span className="ml-auto text-sm text-muted">{format.ago(c.lastMessageAt)}</span>
            <span className="line-clamp-1 w-full text-sm text-muted [overflow-wrap:anywhere]">{c.preview}</span><span className="text-xs text-muted">{source(c)}</span>
          </button></li>
        ))}
      </ul>
      {data?.length === 30 && <Button variant="secondary" className="mt-4" busy={isFetching} onClick={() => { setOlder(items); setBefore(items.at(-1)!.lastMessageAt); }}>{common('loadMore')}</Button>}
      <p className="mt-5 text-sm text-muted">{t('kept', { days: VISITOR_DAYS })}</p>
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open ? name(open) : ''}>{open && <Chat base={base} chat={open} close={() => { setOpen(null); only(waiting); }} />}</Dialog>
    </section>
  );
}

export function ShareAgent({ id }: { id: string }) {
  const t = useTranslations('share'), common = useTranslations('common'), nav = useTranslations('nav'), format = useFormat(), toast = useToast(), client = useQueryClient(), { org, can } = useWorkspace();
  const allowed = can('agents.manage'), base = `/agents/${id}/share`;
  const agent = useOrgQuery<AgentDetail>(`/agents/${id}`, { enabled: allowed }), { data, error, refetch } = useOrgQuery<AgentShareState>(base, { enabled: allowed });
  const [view, setView] = useState<'setup' | 'chats'>('setup'), [round, setRound] = useState(0);
  const put = useMutation({
    mutationFn: (body: { isOn: boolean; settings: ShareSettings }) => api(base, { method: 'PUT', body, org: org.id }),
    onSuccess: async () => { toast(common('saved')); await Promise.all([refetch(), client.invalidateQueries({ queryKey: ['org', org.id, `/agents/${id}`] }), client.invalidateQueries({ queryKey: ['org', org.id, '/agents'] })]); setRound((n) => n + 1); },
  });
  const share = data?.share ?? null, name = agent.data?.name ?? '';
  const turn = (isOn: boolean) => put.mutate({ isOn, settings: share?.settings ?? shareSettingsSchema.parse({}) });
  return (
    <div className="mx-auto max-w-6xl">
      <Link href={`/agents/${id}`} className="mb-3 inline-flex min-h-10 items-center gap-2 text-sm font-medium text-muted hover:text-ink"><ArrowLeft aria-hidden className="size-4" />{name || nav('agents')}</Link>
      <PageTitle>{t('title')}</PageTitle>
      {!allowed && <p className="text-muted">{t('needRight')}</p>}
      {(error ?? agent.error) && <ErrorNote error={error ?? agent.error} onRetry={() => { void refetch(); void agent.refetch(); }} />}
      {allowed && !data && !error && <Skeleton className="h-64" />}
      {data && agent.data && !share && (
        <div className="max-w-2xl">
          <p className="text-lg text-muted">{t('body', { name })}</p>
          <ul className="mt-6 list-disc space-y-2.5 pl-5 marker:text-accent">{(['pay', 'tools', 'secret', ...(agent.data.visibility === 'PRIVATE' ? ['private' as const] : [])] as const).map((r) => <li key={r}>{t(`rules.${r}`)}</li>)}</ul>
          {put.error && <div className="mt-6"><ErrorNote error={put.error} /></div>}
          <Button className="mt-8" busy={put.isPending} onClick={() => turn(true)}>{t('start')}</Button>
        </div>
      )}
      {data && agent.data && share && (
        <>
          <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-3">
            <p className="flex items-center gap-2.5 font-medium"><span aria-hidden className={cn('size-2.5 rounded-full', share.isOn ? 'bg-good' : 'bg-muted')} />{t(share.isOn ? 'on' : 'off')}</p>
            <p className="text-sm text-muted">{t('figures', { chats: format.number(data.chats30), credits: format.number(Math.round(data.credits30 * 10) / 10) })}</p>
            <Button className="ml-auto" variant={share.isOn ? 'secondary' : 'primary'} busy={put.isPending && put.variables?.isOn !== share.isOn} onClick={() => turn(!share.isOn)}>{t(share.isOn ? 'stop' : 'start')}</Button>
          </div>
          {put.error && <div className="mb-6"><ErrorNote error={put.error} /></div>}
          <div className="mb-6 flex gap-6 border-b">{(['setup', 'chats'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className="-mb-px min-h-11 border-b-2 border-transparent font-medium text-muted hover:text-ink aria-pressed:border-accent aria-pressed:text-ink">{t(v)}{v === 'chats' && data.waiting > 0 && <span className="ml-2 rounded-full bg-fill px-2 py-0.5 text-xs font-bold text-on-fill">{data.waiting}<span className="sr-only"> {t('waiting')}</span></span>}</button>)}</div>
          {view === 'chats' ? <Chats base={base} /> : (
            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_23rem]">
              <div className="space-y-6"><LinkCard share={share} name={name} /><WebsiteCard share={share} name={name} /><Settings share={share} today={data.creditsToday} busy={put.isPending} error={null} onSave={(settings) => put.mutate({ isOn: share.isOn, settings })} /></div>
              {share.isOn && <section className="xl:sticky xl:top-6"><h2 className="font-bold">{t('preview')}</h2><p className="mb-3 mt-1 text-sm text-muted">{t('previewHint')}</p><iframe key={round} src={`/a/${share.key}`} title={t('preview')} className="h-[34rem] w-full rounded-3xl border" /></section>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
