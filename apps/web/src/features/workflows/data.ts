'use client';
import type { IntegrationsOverview, WorkflowDetail, WorkflowIssue, WorkflowItem, WorkflowRunDetail } from '@omniai/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { ApiError } from '@/lib/api';

export const useWorkflows = () => useOrgQuery<WorkflowItem[]>('/workflows', { enabled: useWorkspace().can('workflows.use') });
export const useWorkflow = (id: string) => useOrgQuery<WorkflowDetail>(`/workflows/${id}`, { refetchOnWindowFocus: false, staleTime: Infinity });
export const useConnections = () => useOrgQuery<IntegrationsOverview>('/integrations', { enabled: useWorkspace().can('integrations.manage') });
const open = ['RUNNING', 'WAITING'];
/** Looks again every second while something is happening, and now and then while it waits. */
export const useRun = (id: string | null) => useOrgQuery<WorkflowRunDetail>(`/workflow-runs/${id}`, { enabled: !!id, refetchInterval: (q) => { const s = q.state.data?.status; return !s || s === 'RUNNING' ? 1000 : open.includes(s) ? 5000 : false; } });
export const useReload = () => { const c = useQueryClient(); const { org } = useWorkspace(); return (path = '') => c.invalidateQueries({ queryKey: ['org', org.id], predicate: (q) => String(q.queryKey[2]).startsWith(path) }); };

export const issuesOf = (error: unknown): WorkflowIssue[] => (error instanceof ApiError && error.code === 'WF_NOT_READY' && Array.isArray(error.details) ? (error.details as WorkflowIssue[]) : []);
/** What the other side said, for cases our own words cannot cover. */
export const saidBy = (error: unknown): string | null => (error instanceof ApiError && Array.isArray(error.details) ? ((error.details as { field: string; message: string }[]).find((d) => d.field === 'said')?.message ?? null) : null);

/** One sentence for each thing that keeps a workflow from running. */
export function useIssueText() {
  const t = useTranslations('wf'), v = useTranslations('validation');
  return (i: WorkflowIssue) => {
    if (i.code !== 'field') return t(`issues.${i.code}` as 'issues.circle', { x: i.detail ?? '' });
    const root = (i.field ?? '').split('.')[0]!, label = t.has(`f.${root}` as 'f.text') ? t(`f.${root}` as 'f.text') : root;
    return `${label}: ${i.detail && v.has(i.detail as 'required') ? v(i.detail as 'required') : v('invalid')}`;
  };
}
export function useLanguageName() {
  const locale = useLocale();
  // Chrome knows no Sinhala names, so each language is also written in its own way.
  return (code: string) => { const own = new Intl.DisplayNames(code, { type: 'language' }).of(code) ?? code, here = new Intl.DisplayNames(locale, { type: 'language' }).of(code) ?? code; return own === here ? own : `${here} (${own})`; };
}
