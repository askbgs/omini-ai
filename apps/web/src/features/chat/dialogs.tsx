'use client';
import type { ConversationDetail, ShareAccess } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, controlStyles, Dialog, ErrorNote, Field } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

/** One text field and a save button: renaming chats and folders, creating folders. */
export function NameDialog({ title, label, initial, action, onSave, ...props }: Props & { title: string; label: string; initial: string; action: string; onSave: (name: string) => Promise<unknown> }) {
  return <Dialog {...props} title={title}><NameForm label={label} initial={initial} action={action} onSave={onSave} close={() => props.onOpenChange(false)} /></Dialog>;
}
function NameForm({ label, initial, action, onSave, close }: { label: string; initial: string; action: string; onSave: (name: string) => Promise<unknown>; close: () => void }) {
  const [name, setName] = useState(initial);
  const save = useMutation({ mutationFn: onSave, onSuccess: close });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (name.trim()) save.mutate(name.trim()); }}>
      {save.error && <ErrorNote error={save.error} />}
      <Field label={label} value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
      <Button type="submit" busy={save.isPending} disabled={!name.trim()}>{action}</Button>
    </form>
  );
}

export function InstructionsDialog({ value, onSave, ...props }: Props & { value: string; onSave: (text: string) => Promise<unknown> }) {
  const t = useTranslations('chat');
  return <Dialog {...props} title={t('instructions')}><InstructionsForm value={value} onSave={onSave} close={() => props.onOpenChange(false)} /></Dialog>;
}
function InstructionsForm({ value, onSave, close }: { value: string; onSave: (text: string) => Promise<unknown>; close: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const { me } = useWorkspace();
  const [text, setText] = useState(value);
  const [always, setAlways] = useState((me.user.chatInstructions ?? '') === value && !!value);
  const save = useMutation({
    mutationFn: async () => {
      await onSave(text.trim());
      if (always) await api('/users/me', { method: 'PATCH', body: { chatInstructions: text.trim() || null } });
    },
    onSuccess: () => { if (always) router.refresh(); close(); },
  });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {save.error && <ErrorNote error={save.error} />}
      <label className="block space-y-2 text-sm"><span className="block text-muted">{t('chat.instructionsHint')}</span>
        <textarea rows={5} maxLength={4000} className={controlStyles} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <label className="flex items-center gap-2.5 text-sm"><input type="checkbox" className="size-4 accent-action" checked={always} onChange={(e) => setAlways(e.target.checked)} />{t('chat.instructionsDefault')}</label>
      <Button type="submit" busy={save.isPending}>{t('common.save')}</Button>
    </form>
  );
}

export function ShareDialog({ chat, onChanged, ...props }: Props & { chat: ConversationDetail; onChanged: () => void }) {
  const t = useTranslations();
  return <Dialog {...props} title={t('chat.share')}><ShareForm chat={chat} onChanged={onChanged} /></Dialog>;
}
function ShareForm({ chat, onChanged }: { chat: ConversationDetail; onChanged: () => void }) {
  const t = useTranslations();
  const format = useFormat();
  const toast = useToast();
  const { org } = useWorkspace();
  const [access, setAccess] = useState<ShareAccess>(chat.share?.access ?? 'WORKSPACE');
  const share = useMutation({ mutationFn: () => api<{ url: string }>(`/chat/conversations/${chat.id}/share`, { method: 'PUT', body: { access }, org: org.id }), onSuccess: onChanged });
  const stop = useMutation({ mutationFn: () => api(`/chat/conversations/${chat.id}/share`, { method: 'DELETE', org: org.id }), onSuccess: () => { share.reset(); toast(t('chat.sharingStopped')); onChanged(); } });
  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted">{t('chat.shareBody')}</p>
      {(share.error ?? stop.error) && <ErrorNote error={share.error ?? stop.error} />}
      <fieldset className="space-y-1">
        <legend className="sr-only">{t('chat.share')}</legend>
        {(['WORKSPACE', 'LINK'] as const).map((a) => (
          <label key={a} className="flex min-h-10 items-center gap-3 rounded-lg px-2 hover:bg-raised">
            <input type="radio" name="access" className="size-4 accent-action" checked={access === a} onChange={() => { setAccess(a); share.reset(); }} />
            {a === 'WORKSPACE' ? t('chat.shareWorkspace', { name: org.name }) : t('chat.shareLink')}
          </label>
        ))}
      </fieldset>
      {share.data ? (
        <div role="status" className="space-y-3 rounded-xl bg-raised p-4">
          <p className="break-all">{share.data.url}</p>
          <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(share.data.url).then(() => toast(t('common.copied')))}>{t('common.copy')}</Button>
        </div>
      ) : chat.share && <p className="text-muted">{t('chat.sharedSince', { when: format.ago(chat.share.createdAt) })}</p>}
      <div className="flex flex-wrap gap-2">
        {!share.data && <Button busy={share.isPending} onClick={() => share.mutate()}>{t(chat.share ? 'chat.replaceLink' : 'chat.createLink')}</Button>}
        {chat.share && <Button variant="danger" busy={stop.isPending} onClick={() => stop.mutate()}>{t('chat.stopSharing')}</Button>}
      </div>
    </div>
  );
}
