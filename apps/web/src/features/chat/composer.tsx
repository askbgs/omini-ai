'use client';
import { FILE_EXTENSIONS, MAX_FILE_BYTES, MAX_FILES_PER_MESSAGE, type AttachmentItem, type ChatModel } from '@omniai/shared';
import { ArrowUp, FileText, Image as ImageIcon, LoaderCircle, Paperclip, Square, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { MicButton } from '@/features/assistant/voice';
import { useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ModelPicker } from './model-picker';

export interface Draft { content: string; attachments: AttachmentItem[] }

async function uploadFile(file: File, org: string): Promise<AttachmentItem> {
  if (file.size > MAX_FILE_BYTES) throw new ApiError('FILE_TOO_LARGE');
  const body = new FormData();
  body.append('file', file);
  const res = await fetch('/api/v1/chat/attachments', { method: 'POST', body, headers: { 'x-organization-id': org } }).catch(() => { throw new ApiError('NETWORK'); });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(json?.error?.code ?? 'SERVICE_UNAVAILABLE');
  return json as AttachmentItem;
}

export const FileChip = ({ file, children }: { file: AttachmentItem; children?: ReactNode }) => (
  <span className="flex max-w-full items-center gap-2 rounded-lg border bg-bg px-2.5 py-1.5 text-sm">
    {file.kind === 'IMAGE' ? <ImageIcon className="size-4 shrink-0 text-accent" /> : <FileText className="size-4 shrink-0 text-accent" />}
    <span className="truncate">{file.name}</span>{children}
  </span>
);

export function Composer(props: {
  draft: Draft; onDraft: (change: (d: Draft) => Draft) => void; busy: boolean; onSend: () => void; onStop: () => void;
  models: ChatModel[]; model: ChatModel | undefined; onModel: (m: ChatModel) => void;
}) {
  const t = useTranslations('chat');
  const toast = useToast();
  const errorText = useErrorText();
  const { org } = useWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState<{ key: number; name: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const nextKey = useRef(0);
  const { draft, onDraft, busy } = props;
  const ready = !!draft.content.trim() && !reading.length && !!props.model && !busy;
  // Enter pressed while the models or a file are still loading: sent as soon as they are in.
  const [queued, setQueued] = useState(false);
  const submit = () => { if (ready) props.onSend(); else if (draft.content.trim() && !busy) setQueued(true); };
  useEffect(() => {
    if (!queued || !ready) return;
    setQueued(false);
    props.onSend();
  }, [queued, ready, props]);
  // Text typed before the page was ready is in the box but not in the draft yet.
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const early = box.current?.value;
    if (early) onDraft((d) => (d.content ? d : { ...d, content: early }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const add = (files: File[]) => {
    const room = MAX_FILES_PER_MESSAGE - draft.attachments.length - reading.length;
    if (files.length > room) toast(t('tooManyFiles', { n: MAX_FILES_PER_MESSAGE }), true);
    for (const file of files.slice(0, Math.max(0, room))) {
      const key = nextKey.current++;
      setReading((r) => [...r, { key, name: file.name }]);
      uploadFile(file, org.id)
        .then((a) => onDraft((d) => ({ ...d, attachments: [...d.attachments, a] })))
        .catch((e: unknown) => toast(`${file.name}: ${errorText(e)}`, true))
        .finally(() => setReading((r) => r.filter((x) => x.key !== key)));
    }
  };
  const remove = (file: AttachmentItem) => {
    onDraft((d) => ({ ...d, attachments: d.attachments.filter((a) => a.id !== file.id) }));
    api(`/chat/attachments/${file.id}`, { method: 'DELETE', org: org.id }).catch(() => undefined); // unsent files are also cleaned up daily
  };

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); submit(); }}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); setDragging(false); add([...e.dataTransfer.files]); }}
      className={cn('rounded-3xl border bg-panel p-2.5 focus-within:border-accent', dragging && 'border-dashed border-accent')}
    >
      {(draft.attachments.length > 0 || reading.length > 0) && (
        <div className="flex flex-wrap gap-2 p-1.5">
          {draft.attachments.map((a) => (
            <FileChip key={a.id} file={a}>
              {a.truncated && <span className="text-xs text-muted">{t('truncated')}</span>}
              <button type="button" aria-label={t('removeFile', { name: a.name })} onClick={() => remove(a)} className="-m-1 p-1 text-muted hover:text-ink"><X className="size-4" /></button>
            </FileChip>
          ))}
          {reading.map((r) => <span key={r.key} role="status" className="flex max-w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm text-muted"><LoaderCircle className="size-4 shrink-0 animate-spin" /><span className="truncate">{t('reading', { name: r.name })}</span></span>)}
        </div>
      )}
      <textarea
        ref={box} rows={1} value={draft.content} aria-label={t('message')} placeholder={t('placeholder')}
        onChange={(e) => { const { value } = e.target; setQueued(false); onDraft((d) => ({ ...d, content: value })); }}
        onPaste={(e) => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); add(files); } }}
        onKeyDown={(e) => {
          // isComposing: Enter also confirms a word in Tamil and Sinhala input tools. On touch keyboards Enter is a new line.
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || matchMedia('(pointer: coarse)').matches) return;
          e.preventDefault();
          submit();
        }}
        className="block max-h-[40vh] min-h-12 w-full resize-none bg-transparent px-3 py-2.5 text-base outline-none [field-sizing:content] placeholder:text-muted"
      />
      <div className="flex items-center gap-1">
        <input ref={input} type="file" multiple hidden accept={FILE_EXTENSIONS.map((x) => `.${x}`).join(',')} onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ''; }} />
        <Button variant="ghost" size="icon" aria-label={t('attach')} onClick={() => input.current?.click()}><Paperclip className="size-[18px]!" /></Button>
        <ModelPicker models={props.models} value={props.model} onChange={props.onModel} />
        <div className="flex-1" />
        <MicButton to="chat" onText={(said) => { onDraft((d) => ({ ...d, content: d.content.trim() ? `${d.content.trim()} ${said}` : said })); box.current?.focus(); }} />
        {busy
          ? <Button size="icon" variant="secondary" aria-label={t('stop')} onClick={props.onStop}><Square className="size-3.5! fill-current" /></Button>
          : <Button type="submit" size="icon" aria-label={t('send')} disabled={!ready}><ArrowUp className="size-5!" /></Button>}
      </div>
    </form>
  );
}
