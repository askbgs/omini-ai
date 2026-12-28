'use client';
import { isTrigger, type WorkflowDefinition, type WorkflowField } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, ErrorNote, Field } from '@/components/ui';
import { useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { Question } from './question';

const EXAMPLES = { webhook: ['body'], whatsapp_in: ['text', 'name', 'phone'], schedule: [] } as const;

/** Asks for what the start of the workflow would normally bring along, then runs it. */
export function StartDialog({ open, onOpenChange, ...rest }: { open: boolean; onOpenChange: (o: boolean) => void; id: string; definition: WorkflowDefinition; draft: boolean; onStarted: (runId: string) => void }) {
  const t = useTranslations('wf');
  return <Dialog open={open} onOpenChange={onOpenChange} title={t(rest.draft ? 'testTitle' : 'runTitle')}><StartForm {...rest} /></Dialog>;
}

function StartForm({ id, definition, draft, onStarted }: { id: string; definition: WorkflowDefinition; draft: boolean; onStarted: (runId: string) => void }) {
  const t = useTranslations('wf');
  const { org } = useWorkspace();
  const [values, setValues] = useState<Record<string, string>>({});
  const trigger = definition.nodes.find((n) => isTrigger(n.type)), fields = trigger && ['manual', 'form'].includes(trigger.type) ? ((trigger.config.fields ?? []) as WorkflowField[]) : null;
  const examples = trigger && trigger.type in EXAMPLES ? EXAMPLES[trigger.type as 'webhook'] : [];
  const input = () => (trigger?.type === 'webhook' ? { body: json(values.body ?? ''), query: {} } : trigger?.type === 'schedule' ? { time: new Date().toISOString() } : trigger?.type === 'whatsapp_in' ? { kind: 'text', contact_id: '', conversation_id: '', ...values } : values);
  const start = useMutation({ mutationFn: () => api<{ id: string }>(`/workflows/${id}/execute`, { method: 'POST', org: org.id, body: { input: input(), draft } }), onSuccess: (r) => onStarted(r.id) });
  const wrong = start.error instanceof ApiError && start.error.code === 'VALIDATION_FAILED' && Array.isArray(start.error.details) ? (start.error.details as { field: string; message: string }[]) : [];
  return (
    <form method="post" className="space-y-4" onSubmit={(e) => { e.preventDefault(); start.mutate(); }}>
      <p className="text-sm text-muted">{t(draft ? 'testHint' : 'runHint')}</p>
      {start.error && <ErrorNote error={start.error} />}
      {fields?.map((f) => <Question key={f.key} field={f} value={values[f.key] ?? ''} onChange={(x) => setValues((all) => ({ ...all, [f.key]: x }))} error={wrong.find((w) => w.field === f.key)?.message} />)}
      {examples.map((k) => <Field key={k} label={t(`out.${k}`)} placeholder={k === 'body' ? '{"order": "A-17"}' : undefined} value={values[k] ?? ''} onChange={(e) => setValues((all) => ({ ...all, [k]: e.target.value }))} />)}
      <Button type="submit" busy={start.isPending}>{t(draft ? 'test' : 'run')}</Button>
    </form>
  );
}
const json = (text: string): unknown => { try { return JSON.parse(text); } catch { return text; } };
