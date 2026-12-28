'use client';
import { isTrigger, type WorkflowIssue, type WorkflowNode } from '@omniai/shared';
import { Copy, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, Field, SelectField } from '@/components/ui';
import { Control, type PanelContext } from './controls';
import { useIssueText } from './data';
import { FIELDS, ICONS } from './meta';

export function StepPanel({ ctx, issues, onChange, onClose, onRemove, onCopy }: { ctx: PanelContext; issues: WorkflowIssue[]; onChange: (patch: Partial<WorkflowNode>) => void; onClose: () => void; onRemove: () => void; onCopy: () => void }) {
  const t = useTranslations('wf');
  const text = useIssueText();
  const { node } = ctx, Icon = ICONS[node.type], start = isTrigger(node.type);
  const set = (patch: Record<string, unknown>) => onChange({ config: { ...node.config, ...patch } });
  const specs = FIELDS[node.type].filter((f) => !f.when || f.when(node.config)), shown = new Set(specs.map((f) => f.k));
  const fieldOf = (i: WorkflowIssue) => i.field?.split('.')[0];
  const general = issues.filter((i) => !shown.has(fieldOf(i) ?? ''));
  return (
    <section aria-label={t('settingsOf', { x: node.name || t(`types.${node.type}`) })} className="flex h-full min-h-0 flex-col">
      <header className="flex items-start gap-3 border-b p-4">
        <span className={start ? 'grid size-9 shrink-0 place-items-center rounded-xl bg-fill text-on-fill' : 'grid size-9 shrink-0 place-items-center rounded-xl bg-raised'}><Icon className="size-[18px]" /></span>
        <div className="min-w-0 flex-1"><h2 className="font-semibold leading-snug">{t(`types.${node.type}`)}</h2><p className="text-sm text-muted">{t(`about.${node.type}`)}</p></div>
        <Button variant="ghost" size="icon" className="-mr-2 -mt-1" aria-label={t('closePanel')} onClick={onClose}><X /></Button>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4">
        {general.length > 0 && <ul role="alert" className="space-y-1 rounded-2xl border border-bad/40 bg-bad/10 p-3 text-sm">{general.map((i, n) => <li key={n}>{text(i)}</li>)}</ul>}
        {specs.map((f) => {
          const issue = issues.find((i) => fieldOf(i) === f.k);
          return <Control key={`${node.id}-${f.k}`} spec={f} ctx={ctx} value={node.config[f.k]} onChange={(v) => set({ [f.k]: v })} setConfig={set} error={issue && text(issue)} />;
        })}
        <details className="group border-t pt-4" open={!specs.length || undefined}>
          <summary className="cursor-pointer text-sm font-medium text-muted hover:text-ink">{t('more')}</summary>
          <div className="mt-4 space-y-4">
            <Field label={t('ownName')} placeholder={t(`types.${node.type}`)} maxLength={80} value={node.name} onChange={(e) => onChange({ name: e.target.value })} />
            {!start && <SelectField label={t('onError')} value={node.onError} onChange={(e) => onChange({ onError: e.target.value as 'stop' })}><option value="stop">{t('errorStop')}</option><option value="continue">{t('errorContinue')}</option></SelectField>}
            {!start && <SelectField label={t('retries')} hint={t('retriesHint')} value={node.retries} onChange={(e) => onChange({ retries: Number(e.target.value) })}>{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{t('times', { n })}</option>)}</SelectField>}
          </div>
        </details>
      </div>
      <footer className="flex flex-wrap gap-2 border-t p-3">
        {!start && <Button size="sm" variant="secondary" onClick={onCopy}><Copy />{t('duplicate')}</Button>}
        <Button size="sm" variant="danger" onClick={onRemove}><Trash2 />{t('removeStep')}</Button>
      </footer>
    </section>
  );
}
