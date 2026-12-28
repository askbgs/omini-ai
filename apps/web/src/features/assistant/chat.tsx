'use client';
import { DOCUMENT_EXTENSIONS, MAX_FILE_BYTES, type DocumentItem, type ThreadItem } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, FileText, History, LoaderCircle, NotebookPen, Paperclip, Plus, Square, Volume2, VolumeX, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Dialog, ErrorNote, Skeleton, TextArea, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { RunView } from '@/features/agents/run-view';
import { useRuns } from '@/features/agents/use-run';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { AssistantTabs, useAssistant } from './frame';
import { MicButton, SpeakButton, useSpeaker } from './voice';

const READ_KEY = 'omniai:assistant:read';

function Threads({ current, onOpen }: { current: string | null; onOpen: (id: string) => void }) {
  const t = useTranslations('agents');
  const format = useFormat();
  const { data, error } = useOrgQuery<ThreadItem[]>('/assistant/threads');
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Skeleton className="h-24" />;
  if (!data.length) return <p className="text-sm text-muted">{t('noHistory')}</p>;
  return (
    <ul className="-mx-3 space-y-0.5 text-sm">
      {data.map((x) => (
        <li key={x.id}><button type="button" aria-current={x.id === current || undefined} onClick={() => onOpen(x.id)} className="w-full rounded-xl px-3 py-2.5 text-left hover:bg-raised aria-current:bg-raised">
          <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{x.title}</span>
          <span className="flex flex-wrap gap-x-3 text-muted"><span>{format.ago(x.lastRunAt)}</span><span>{t('credits', { credits: format.number(x.credits) })}</span>{x.status === 'WAITING_APPROVAL' && <span className="text-accent">{t('waiting')}</span>}</span>
        </button></li>
      ))}
    </ul>
  );
}

/** The draft comes from the AI, and only what the person saves is kept. */
function Note({ threadId, onDone }: { threadId: string; onDone: () => void }) {
  const t = useTranslations('asst'), common = useTranslations('common');
  const { org } = useWorkspace();
  const toast = useToast(), client = useQueryClient();
  const [text, setText] = useState<string | null>(null);
  const draft = useMutation({ mutationFn: () => api<{ text: string }>(`/assistant/threads/${threadId}/summary`, { method: 'POST', org: org.id }), onSuccess: (r) => setText(r.text) });
  const save = useMutation({ mutationFn: () => api('/assistant/memory', { method: 'POST', org: org.id, body: { kind: 'SUMMARY', content: text } }), onSuccess: async () => { toast(common('saved')); await client.invalidateQueries({ queryKey: ['org', org.id, '/assistant/memory'] }); onDone(); } });
  const { mutate } = draft;
  const asked = useRef(false);
  useEffect(() => { if (!asked.current) { asked.current = true; mutate(); } }, [mutate]);
  if (draft.error) return <ErrorNote error={draft.error} onRetry={() => draft.mutate()} />;
  if (text === null) return <p role="status" className="flex items-center gap-2 text-sm text-muted"><LoaderCircle className="size-4 animate-spin" />{t('noteWriting')}</p>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-4">
      {save.error && <ErrorNote error={save.error} />}
      <TextArea label={t('noteLabel')} hint={t('noteHint')} value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" busy={save.isPending} disabled={!text.trim()}>{t('noteSave')}</Button>
    </form>
  );
}

export function AssistantChat({ start: first }: { start: string | null }) {
  const t = useTranslations();
  const { org, me, can } = useWorkspace();
  const toast = useToast(), errorText = useErrorText(), client = useQueryClient(), speaker = useSpeaker();
  const { data: view, error } = useAssistant();
  const [threadId, setThreadId] = useState(first);
  const [dialog, setDialog] = useState<'threads' | 'note' | null>(null);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [uploading, setUploading] = useState(0);
  const [reading, setReading] = useState(false);
  const { runs, live, start, decide, stop, error: runsError, loading, refetch } = useRuns('/assistant', threadId);
  const box = useRef<HTMLTextAreaElement>(null), picker = useRef<HTMLInputElement>(null);
  useEffect(() => { if (box.current?.value) setText(box.current.value); try { setReading(localStorage.getItem(READ_KEY) === '1'); } catch { /* private mode */ } }, []);
  const open = (next: string | null) => { history.replaceState(null, '', `/assistant${next ? `?thread=${next}` : ''}`); setThreadId(next); setDialog(null); };

  const scroller = useRef<HTMLDivElement>(null), follow = useRef(true);
  useLayoutEffect(() => { const el = scroller.current; if (el && follow.current && (runs.length || live)) el.scrollTop = el.scrollHeight; });

  const last = runs.at(-1), blocked = !!live || last?.status === 'RUNNING' || last?.status === 'WAITING_APPROVAL', ready = !!text.trim() && !blocked && !uploading && !!view && !view.modelProblem;
  // Reads a fresh answer aloud once, if the person likes that.
  const heard = useRef<string | null>(null);
  useEffect(() => { if (live?.run) heard.current = live.run.id; }, [live]);
  useEffect(() => { if (reading && !live && last?.status === 'COMPLETE' && heard.current === last.id) { heard.current = null; speaker.speak(last.id, last.output); } }, [reading, live, last, speaker]);

  const send = () => {
    if (!ready) return;
    const input = [text.trim(), ...files.map((f) => `[${f}]`)].join('\n'), before = { text, files };
    setText(''); setFiles([]); follow.current = true;
    start(input, (run) => { if (!threadId) open(run.threadId); }).catch((e: unknown) => { toast(errorText(e), true); setText((now) => now || before.text); setFiles((now) => (now.length ? now : before.files)); });
  };
  /** Files go to the person's own documents, where the assistant finds them again later. */
  const add = async (list: File[]) => {
    for (const file of list) {
      setUploading((n) => n + 1);
      try {
        if (file.size > MAX_FILE_BYTES) throw new ApiError('FILE_TOO_LARGE');
        const { id } = await api<{ id: string }>('/assistant/documents', { method: 'POST', org: org.id });
        const body = new FormData();
        body.append('file', file);
        const res = await fetch(`/api/v1/knowledge-bases/${id}/documents`, { method: 'POST', body, headers: { 'x-organization-id': org.id } }).catch(() => { throw new ApiError('NETWORK'); });
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new ApiError(json?.error?.code ?? 'SERVICE_UNAVAILABLE');
        setFiles((f) => [...f, (json as DocumentItem).name]);
      } catch (e) { toast(`${file.name}: ${errorText(e)}`, true); } finally { setUploading((n) => n - 1); }
    }
    void client.invalidateQueries({ queryKey: ['org', org.id, '/assistant'] });
  };
  const toggleReading = () => { const next = !reading; setReading(next); if (!next) speaker.stop(); try { localStorage.setItem(READ_KEY, next ? '1' : '0'); } catch { /* private mode */ } };

  if (!can('assistant.use')) return <div className="px-4 py-8 sm:px-8"><p className="text-muted">{t('asst.viewerOnly')}</p></div>;
  const stoppable = live?.run?.id ?? (last?.status === 'RUNNING' || last?.status === 'WAITING_APPROVAL' ? last.id : null);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b pr-2 sm:pr-4">
        <AssistantTabs className="min-w-0 flex-1 border-b-0 px-2 sm:px-4" />
        {last?.status === 'COMPLETE' && threadId && !live && <Button variant="ghost" size="icon" aria-label={t('asst.note')} title={t('asst.note')} onClick={() => setDialog('note')}><NotebookPen className="size-[18px]!" /></Button>}
        <Button variant="ghost" size="icon" aria-label={t('agents.history')} title={t('agents.history')} onClick={() => setDialog('threads')}><History className="size-[18px]!" /></Button>
        {(threadId || runs.length > 0) && <Button variant="ghost" size="icon" aria-label={t('agents.newConversation')} title={t('agents.newConversation')} disabled={!!live} onClick={() => open(null)}><Plus className="size-[18px]!" /></Button>}
      </div>

      <div ref={scroller} onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-10 px-4 py-8 sm:px-6">
          {(error ?? runsError) && <ErrorNote error={error ?? runsError} onRetry={() => void refetch()} />}
          {loading && <Skeleton className="h-32" />}
          {!runs.length && !live && !loading && (
            <div className="pt-[4vh]">
              <h1 className="text-3xl font-extrabold tracking-tight [overflow-wrap:anywhere] sm:text-5xl">{t('asst.hello', { name: me.user.name.split(' ')[0]! })}</h1>
              <p className="mt-3 max-w-prose text-lg text-muted">{t('asst.intro')}</p>
              <ul className="mt-8 flex flex-col items-start gap-2">
                {(t.raw('asst.ideas') as string[]).map((idea) => <li key={idea}><button type="button" onClick={() => { setText(idea); box.current?.focus(); }} className="rounded-2xl bg-panel px-4 py-3 text-left hover:bg-raised">{idea}</button></li>)}
              </ul>
            </div>
          )}
          {runs.map((r) => {
            const now = live?.run?.id === r.id;
            return <RunView key={r.id} run={r} agentName={t('nav.assistant')} live={now} text={now ? live.text : ''} thinking={now && live.thinking} approvalTitle={t('asst.approvalTitle')} actions={<SpeakButton id={r.id} text={r.output} speaker={speaker} />}
              onDecide={(a, d) => void decide(r, a, d).catch((e: unknown) => { toast(errorText(e), true); void refetch(); })} />;
          })}
          {live && !live.run && <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-br-lg bg-raised px-5 py-3 [overflow-wrap:anywhere]">{live.input}</p>}
        </div>
      </div>

      <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 sm:px-6 sm:pb-5">
        {view?.modelProblem && <p role="alert" className="mb-2 px-2 text-sm text-bad">{t(`errors.${view.modelProblem}`)}</p>}
        <form onSubmit={(e) => { e.preventDefault(); send(); }} className="rounded-3xl border bg-panel p-2.5 focus-within:border-accent">
          {(files.length > 0 || uploading > 0) && (
            <div className="flex flex-wrap gap-2 p-1.5">
              {files.map((f, i) => <span key={`${f}${i}`} className="flex max-w-full items-center gap-2 rounded-lg border bg-bg px-2.5 py-1.5 text-sm"><FileText className="size-4 shrink-0 text-accent" /><span className="truncate">{f}</span><button type="button" aria-label={t('chat.removeFile', { name: f })} onClick={() => setFiles((all) => all.filter((_, j) => j !== i))} className="-m-1 p-1 text-muted hover:text-ink"><X className="size-4" /></button></span>)}
              {uploading > 0 && <span role="status" className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm text-muted"><LoaderCircle className="size-4 animate-spin" />{t('asst.uploading')}</span>}
            </div>
          )}
          <textarea
            ref={box} rows={1} value={text} maxLength={19_000} aria-label={t('asst.message')} placeholder={t(last?.status === 'WAITING_APPROVAL' && !live ? 'agents.answerFirst' : 'asst.message')} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || matchMedia('(pointer: coarse)').matches) return; e.preventDefault(); send(); }}
            className="block max-h-[35vh] min-h-12 w-full resize-none bg-transparent px-3 py-2.5 text-base outline-none [field-sizing:content] placeholder:text-muted"
          />
          <div className="flex items-center gap-1">
            <input ref={picker} type="file" multiple hidden accept={DOCUMENT_EXTENSIONS.map((x) => `.${x}`).join(',')} onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ''; }} />
            <Button variant="ghost" size="icon" aria-label={t('chat.attach')} title={t('asst.attachHint')} onClick={() => picker.current?.click()}><Paperclip className="size-[18px]!" /></Button>
            <Button variant="ghost" size="icon" aria-pressed={reading} aria-label={t('asst.readAnswers')} title={t('asst.readAnswers')} className="aria-pressed:text-accent" onClick={toggleReading}>{reading ? <Volume2 className="size-[18px]!" /> : <VolumeX className="size-[18px]!" />}</Button>
            <div className="flex-1" />
            <MicButton disabled={blocked} onText={(said) => { setText((now) => (now.trim() ? `${now.trim()} ${said}` : said)); box.current?.focus(); }} />
            {stoppable
              ? <Button size="icon" variant="secondary" aria-label={t('chat.stop')} title={t('chat.stop')} onClick={() => void stop(stoppable).catch((e: unknown) => toast(errorText(e), true))}><Square className="size-3.5! fill-current" /></Button>
              : <Button type="submit" size="icon" aria-label={t('chat.send')} disabled={!ready}><ArrowUp className="size-5!" /></Button>}
          </div>
        </form>
      </div>
      <Dialog open={dialog === 'threads'} onOpenChange={(o) => !o && setDialog(null)} title={t('agents.history')}><Threads current={threadId} onOpen={open} /></Dialog>
      <Dialog open={dialog === 'note'} onOpenChange={(o) => !o && setDialog(null)} title={t('asst.note')}>{threadId && <Note threadId={threadId} onDone={() => setDialog(null)} />}</Dialog>
    </div>
  );
}
