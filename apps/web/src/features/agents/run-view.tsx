'use client';
import type { RunItem, RunStep } from '@omniai/shared';
import { Check, ChevronDown, CircleSlash, Copy, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { Markdown } from '@/features/chat/markdown';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

/** The one argument that tells a reader what the step was about. */
function subject({ tool, input: i }: RunStep): string {
  const value = { knowledge: i.query, web_search: i.query, web_page: i.url, calculator: i.expression, memory: i.fact, email: i.to, api: `${String(i.method)} ${String(i.url)}`, delegate: i.agent, unknown: i.tool,
    tasks: i.title, reminder: i.text, calendar: i.from, calendar_change: i.title ?? i.delete, mail: i.subject ?? i.query, mail_send: i.to, documents: i.document }[tool];
  return typeof value === 'string' ? value : '';
}

function Step({ step }: { step: RunStep }) {
  const t = useTranslations('agents');
  const format = useFormat();
  const [open, setOpen] = useState(false);
  const Icon = { RUNNING: LoaderCircle, WAITING_APPROVAL: LoaderCircle, COMPLETE: Check, DENIED: CircleSlash, FAILED: TriangleAlert }[step.status];
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-9 w-full items-center gap-2.5 rounded-xl px-2 py-1 text-left text-sm text-muted hover:bg-panel hover:text-ink">
        <Icon className={cn('size-4 shrink-0', step.status === 'RUNNING' && 'animate-spin text-accent', step.status === 'COMPLETE' && 'text-good', step.status === 'FAILED' && 'text-bad')} />
        <span className="shrink-0 font-medium">{t(`step.${step.tool}`)}</span>
        <span className="min-w-0 flex-1 truncate">{subject(step)}</span>
        {step.status === 'DENIED' && <span className="shrink-0">{t('declined')}</span>}
        {step.durationMs > 0 && <span className="shrink-0 text-xs tabular-nums">{t('seconds', { n: format.number(Math.max(0.1, Math.round(step.durationMs / 100) / 10)) })}</span>}
        <ChevronDown className={cn('size-3.5 shrink-0', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="mb-3 ml-4 space-y-3 border-l pl-5 pt-1 text-sm">
          <Details input={step.input} />
          {step.output && <div><p className="mb-1 font-medium">{t('result')}</p><pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-xl bg-panel p-3 font-sans text-muted [overflow-wrap:anywhere]">{step.output}</pre></div>}
        </div>
      )}
    </li>
  );
}

/** The database keeps no order, and a mail reads from top to bottom. What is not listed comes last. */
const ORDER = ['change', 'delete', 'from', 'to', 'answers', 'subject', 'body', 'title', 'when', 'method', 'url', 'location', 'notes', 'account'];
const rank = (k: string) => (ORDER.indexOf(k) + 1 || ORDER.length + 1);

const Details = ({ input }: { input: Record<string, unknown> }) => {
  const t = useTranslations('agents.field');
  return (
    <dl className="space-y-1.5">
      {Object.entries(input).filter(([, v]) => v !== '' && v !== null).sort(([a], [b]) => rank(a) - rank(b)).map(([k, v]) => (
        <div key={k} className="grid grid-cols-[6.5rem_1fr] gap-3"><dt className="opacity-70">{t.has(k as 'url') ? t(k as 'url') : k}</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{typeof v === 'string' ? v : JSON.stringify(v)}</dd></div>
      ))}
    </dl>
  );
};

/** Shows every waiting action in full. The run continues when each has an answer. */
function Approval({ steps, title, onDecide }: { steps: RunStep[]; title: string; onDecide: (approve: string[], decline: string[]) => void }) {
  const t = useTranslations('agents');
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const answer = (id: string, yes: boolean) => {
    const next = { ...answers, [id]: yes };
    setAnswers(next);
    if (steps.every((s) => s.id in next)) onDecide(steps.filter((s) => next[s.id]).map((s) => s.id), steps.filter((s) => !next[s.id]).map((s) => s.id));
  };
  return (
    <section role="alert" className="my-4 rounded-3xl bg-fill p-5 text-on-fill sm:p-6">
      <h3 className="text-lg font-bold">{title}</h3>
      <ul className="mt-3 space-y-5">
        {steps.map((s) => (
          <li key={s.id} className="text-sm">
            <p className="mb-2 font-semibold">{t(`ask.${s.tool}`)}</p>
            <Details input={s.input} />
            {s.id in answers
              ? <p className="mt-3 font-semibold">{t(answers[s.id] ? 'approved' : 'declined')}</p>
              : <div className="mt-4 flex flex-wrap gap-2">
                  <Button className="bg-on-fill text-fill hover:bg-on-fill/85 focus-visible:outline-on-fill" onClick={() => answer(s.id, true)}>{t('approve')}</Button>
                  <Button variant="ghost" className="border border-on-fill/40 text-on-fill hover:bg-on-fill/10 hover:text-on-fill focus-visible:outline-on-fill" onClick={() => answer(s.id, false)}>{t('decline')}</Button>
                </div>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Sources({ run }: { run: RunItem }) {
  const t = useTranslations('agents');
  const format = useFormat();
  if (!run.sources.length) return null;
  // Everything found is in the steps. Here only what the answer refers to, unless it forgot to say.
  const cited = run.sources.filter((s) => run.output.includes(`[${s.n}]`));
  const sources = cited.length ? cited : run.sources;
  return (
    <details className="mt-4 text-sm" open={sources.length <= 4}>
      <summary className="cursor-pointer font-medium">{t('sources', { count: sources.length })}</summary>
      <ol className="mt-2 space-y-1.5">
        {sources.map((s) => (
          <li key={s.n} className="flex items-baseline gap-2.5">
            <span className="w-6 shrink-0 text-right tabular-nums text-accent">{s.n}</span>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {s.url && /^https?:/.test(s.url) ? <a href={s.url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-4">{s.title}</a> : s.title}
              <span className="text-muted">{s.location && `, ${s.location}`}{s.similarity !== null && ` (${t('match', { percent: format.number(Math.round(s.similarity * 100)) })})`}</span>
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

export function RunView({ run, agentName, text, thinking, live, approvalTitle, actions, onDecide }: { run: RunItem; /** Names who is asking. */ approvalTitle?: string; /** More buttons under a finished answer. */ actions?: ReactNode; agentName: string; text: string; thinking: boolean; live: boolean; onDecide: (approve: string[], decline: string[]) => void }) {
  const t = useTranslations();
  const format = useFormat();
  const toast = useToast();
  const waiting = run.steps.filter((s) => s.status === 'WAITING_APPROVAL');
  const steps = run.steps.filter((s) => s.status !== 'WAITING_APPROVAL');
  const answer = text || run.output;
  return (
    <div className="space-y-6">
      <article aria-label={t('chat.you')} className="flex justify-end"><p className="max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-br-lg bg-raised px-5 py-3 [overflow-wrap:anywhere]">{run.input}</p></article>
      <article aria-label={agentName}>
        {steps.length > 0 && <ul className="-ml-2 mb-3">{steps.map((s) => <Step key={s.id} step={s} />)}</ul>}
        {run.status === 'WAITING_APPROVAL' && !live && <Approval key={waiting.map((s) => s.id).join()} steps={waiting} title={approvalTitle ?? t('agents.approvalTitle')} onDecide={onDecide} />}
        {answer && <Markdown text={answer} />}
        {run.status === 'RUNNING' && !answer && !run.steps.some((s) => s.status === 'RUNNING') && (
          <p role="status" className="flex items-center gap-2.5 text-muted">
            <span className="flex gap-1" aria-hidden>{[0, 1, 2].map((i) => <span key={i} className="size-1.5 animate-pulse rounded-full bg-fill" style={{ animationDelay: `${i * 200}ms` }} />)}</span>
            {t(thinking ? 'chat.thinking' : 'agents.working')}
          </p>
        )}
        {run.status === 'FAILED' && <p role="alert" className="text-sm text-bad">{t(`errors.${run.errorCode ?? 'INTERNAL'}`)} {run.credits > 0 && <span className="text-muted">{t('agents.failedCost')}</span>}</p>}
        {run.status === 'STOPPED' && <p className="text-sm text-muted">{t('agents.stopped')}</p>}
        {run.status === 'COMPLETE' && <>
          <Sources run={run} />
          <div className="-ml-2 mt-1 flex min-h-9 items-center text-xs text-muted">
            <Button variant="ghost" size="sm" className="size-9 min-h-0 p-0" aria-label={t('chat.copy')} title={t('chat.copy')} onClick={() => void navigator.clipboard.writeText(run.output).then(() => toast(t('chat.copied')))}><Copy /></Button>
            {actions}
            <span className="ml-2">{t('agents.runCost', { credits: format.number(Number(run.credits.toFixed(2)) || run.credits), seconds: format.number(Math.max(1, Math.round(run.durationMs / 1000))) })}</span>
          </div>
        </>}
      </article>
    </div>
  );
}
