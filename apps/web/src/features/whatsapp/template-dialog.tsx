'use client';
import type { WaMessageItem } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Dialog, Field, SelectField, Skeleton } from '@/components/ui';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { fillBlanks, useNumbers, useTemplates, useWaReload } from './data';
import { MetaErrorNote } from './frame';

/** The only way to write to someone first, or after 24 hours: a text that Meta approved. */
export function TemplateDialog({ open, onOpenChange, to, onSent }: { open: boolean; onOpenChange: (o: boolean) => void; to: { conversationId: string; numberId: string } | { contactId: string }; onSent?: () => void }) {
  const t = useTranslations('wa');
  return <Dialog open={open} onOpenChange={onOpenChange} title={t('sendTemplate')}><TemplateForm to={to} onSent={() => { onOpenChange(false); onSent?.(); }} /></Dialog>;
}

function TemplateForm({ to, onSent }: { to: { conversationId: string; numberId: string } | { contactId: string }; onSent: () => void }) {
  const t = useTranslations('wa');
  const { org } = useWorkspace();
  const reload = useWaReload();
  const { data: numbers } = useNumbers();
  const { data: templates } = useTemplates();
  const [chosenNumber, setNumber] = useState('');
  const [templateId, setTemplate] = useState('');
  const [params, setParams] = useState<string[]>([]);
  const numberId = 'numberId' in to ? to.numberId : chosenNumber || numbers?.[0]?.id;
  const usable = templates?.filter((x) => x.sendable && x.connectionId === numbers?.find((n) => n.id === numberId)?.connectionId) ?? [];
  const template = usable.find((x) => x.id === templateId) ?? usable[0];
  const send = useMutation({
    mutationFn: () => api<WaMessageItem>('/whatsapp/messages', { method: 'POST', org: org.id, body: { ...('conversationId' in to ? { conversationId: to.conversationId } : { contactId: to.contactId, numberId }), templateId: template!.id, params: Array.from({ length: template!.blanks }, (_, i) => params[i] ?? '') } }),
    onSuccess: async () => { await reload(); onSent(); },
  });
  if (!numbers || !templates) return <Skeleton className="h-40" />;
  if (!template) return <div className="space-y-4"><p className="text-sm">{t('noTemplates')}</p><Button asChild variant="secondary"><Link href="/whatsapp/templates">{t('tabs.templates')}</Link></Button></div>;
  const filled = Array.from({ length: template.blanks }, (_, i) => params[i]?.trim()).every(Boolean);
  return (
    <form method="post" className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
      {'contactId' in to && numbers.length > 1 && <SelectField label={t('fromNumber')} value={numberId} onChange={(e) => setNumber(e.target.value)}>{numbers.map((n) => <option key={n.id} value={n.id}>{n.name} ({n.displayNumber})</option>)}</SelectField>}
      <SelectField label={t('template')} value={template.id} onChange={(e) => { setTemplate(e.target.value); setParams([]); }}>{usable.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.language})</option>)}</SelectField>
      {Array.from({ length: template.blanks }, (_, i) => <Field key={i} label={t('blank', { n: i + 1 })} value={params[i] ?? ''} maxLength={1000} onChange={(e) => setParams((p) => { const next = [...p]; next[i] = e.target.value; return next; })} />)}
      <div className="whitespace-pre-wrap rounded-2xl bg-raised p-4 text-sm [overflow-wrap:anywhere]">{[template.header, fillBlanks(template.body, params), template.footer].filter(Boolean).join('\n\n')}</div>
      <p className="text-sm text-muted">{t('templateCost')}</p>
      {send.error && <MetaErrorNote error={send.error} />}
      <Button type="submit" busy={send.isPending} disabled={!filled}>{t('send')}</Button>
    </form>
  );
}
