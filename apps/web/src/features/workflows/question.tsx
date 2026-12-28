'use client';
import type { WorkflowField } from '@omniai/shared';
import { useTranslations } from 'next-intl';
import { Field, SelectField, TextArea } from '@/components/ui';

/** One question of a form, for customers and for starting by hand. */
export function Question({ field: f, value, onChange, error }: { field: WorkflowField; value: string; onChange: (v: string) => void; error?: string }) {
  const t = useTranslations('wf'), v = useTranslations('validation');
  const label = f.required ? f.label || f.key : t('optional', { x: f.label || f.key });
  if (f.type === 'choice') return <div className="space-y-1.5"><SelectField label={label} value={value} aria-invalid={!!error} onChange={(e) => onChange(e.target.value)}><option value="">{t('choose')}</option>{f.options.map((o) => <option key={o}>{o}</option>)}</SelectField>{error && <p className="text-sm text-bad">{v(error as 'required')}</p>}</div>;
  if (f.type === 'long') return <TextArea label={label} rows={4} maxLength={5000} className="min-h-28" value={value} error={error} onChange={(e) => onChange(e.target.value)} />;
  return <Field label={label} type={{ text: 'text', email: 'email', phone: 'tel', number: 'text' }[f.type]} inputMode={f.type === 'number' ? 'decimal' : undefined} autoComplete={f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : undefined} maxLength={500} value={value} error={error} onChange={(e) => onChange(e.target.value)} />;
}
