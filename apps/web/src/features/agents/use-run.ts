'use client';
import type { AgentRunEvent, RunItem } from '@omniai/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { streamReply } from '@/lib/chat-stream';

export interface LiveRun { run: RunItem | null; input: string; text: string; thinking: boolean }

/** One conversation with an agent or the personal assistant: finished runs from the server, plus the one being written here. `base` is the path of whoever answers. */
export function useRuns(base: string, threadId: string | null) {
  const { org } = useWorkspace();
  const client = useQueryClient();
  const [live, setLive] = useState<LiveRun | null>(null);
  const frame = useRef(0);
  const path = `${base}/executions?threadId=${threadId}`;
  const query = useOrgQuery<RunItem[]>(path, {
    enabled: !!threadId,
    // Started in another tab, or before a reload: follow it until it is done.
    refetchInterval: (q) => (!live && q.state.data?.some((r) => r.status === 'RUNNING') ? 1500 : false),
  });

  const follow = useCallback(async (url: string, body: object, input: string, onStart?: (run: RunItem) => void) => {
    setLive({ run: null, input, text: '', thinking: false });
    let text = '', key = threadId;
    try {
      await streamReply<AgentRunEvent>(url, org.id, body, (e) => {
        if (e.type === 'start') { key = e.run.threadId; setLive((l) => l && { ...l, run: e.run }); onStart?.(e.run); }
        else if (e.type === 'thinking') setLive((l) => l && (l.thinking ? l : { ...l, thinking: true }));
        else if (e.type === 'text') {
          text += e.text;
          frame.current ||= requestAnimationFrame(() => { frame.current = 0; setLive((l) => l && { ...l, text, thinking: false }); });
        } else if (e.type === 'step') {
          text = '';
          setLive((l) => l?.run ? { ...l, text: '', thinking: false, run: { ...l.run, steps: l.run.steps.some((s) => s.id === e.step.id) ? l.run.steps.map((s) => (s.id === e.step.id ? e.step : s)) : [...l.run.steps, e.step] } } : l);
        } else if (e.type === 'end') setLive((l) => l && { ...l, run: e.run, text: '' });
      });
      if (key) await client.invalidateQueries({ queryKey: ['org', org.id, `${base}/executions?threadId=${key}`] });
      void client.invalidateQueries({ queryKey: ['org', org.id, `${base}/threads`] });
      // A run can change almost anything the person keeps here.
      void client.invalidateQueries({ queryKey: ['org', org.id], predicate: (q) => typeof q.queryKey[2] === 'string' && q.queryKey[2].startsWith(`${base}/`) && !q.queryKey[2].includes('/executions') });
      void client.invalidateQueries({ queryKey: ['org', org.id, '/billing/credits'] });
    } finally {
      setLive(null);
    }
  }, [base, client, org.id, threadId]);

  const start = (input: string, onStart: (run: RunItem) => void) => follow(`${base}/execute`, { input, ...(threadId && { threadId }) }, input, onStart);
  const decide = (run: RunItem, approve: string[], decline: string[]) => follow(`/agent-executions/${run.id}/decide`, { approve, decline }, run.input);
  const stop = (id: string) => api(`/agent-executions/${id}/stop`, { method: 'POST', org: org.id }).then(() => client.invalidateQueries({ queryKey: ['org', org.id, path] }));

  const runs = query.data ?? [];
  const shown = live?.run ? (runs.some((r) => r.id === live.run!.id) ? runs.map((r) => (r.id === live.run!.id ? live.run! : r)) : [...runs, live.run]) : runs;
  return { runs: shown, live, start, decide, stop, error: query.error, loading: !!threadId && query.isPending && !live, refetch: query.refetch };
}
