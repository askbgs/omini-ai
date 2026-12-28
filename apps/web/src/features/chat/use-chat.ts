'use client';
import type { AttachmentItem, ChatStreamEvent, ConversationDetail, ConversationItem } from '@omniai/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { streamReply } from '@/lib/chat-stream';

/** A reply being written, kept here until the server's copy replaces it. */
export interface Live {
  /** The question as typed, shown until the server confirms it. Null when an answer is being rewritten. */
  question: { content: string; attachments: AttachmentItem[] } | null;
  /** The message the new branch grows from. */
  parentId: string | null;
  assistantId: string | null;
  text: string;
  thinking: boolean;
  trimmed: boolean;
}

export type SendInput = { modelId: string; content: string; attachments: AttachmentItem[]; parentId?: string | null };

export function useConversation(id: string | null, live: boolean) {
  const { org } = useWorkspace();
  return useQuery({
    queryKey: ['org', org.id, 'conversation', id], enabled: !!id,
    queryFn: () => api<ConversationDetail>(`/chat/conversations/${id}`, { org: org.id }),
    // A reply started in another tab, or before a reload: follow it until it is done.
    refetchInterval: (q) => (!live && q.state.data?.messages.some((m) => m.status === 'STREAMING') ? 1500 : false),
  });
}

export function useChat() {
  const { org } = useWorkspace();
  const queryClient = useQueryClient();
  const [live, setLive] = useState<Record<string, Live>>({});
  const frame = useRef<Record<string, number>>({});

  const refresh = useCallback(async (id: string) => {
    await queryClient.invalidateQueries({ queryKey: ['org', org.id, 'conversation', id] });
    void queryClient.invalidateQueries({ queryKey: ['org', org.id, 'conversations'] });
  }, [org.id, queryClient]);

  const run = useCallback(async (id: string, path: string, body: unknown, start: Pick<Live, 'question' | 'parentId'>) => {
    const patch = (change: (l: Live) => Live) => setLive((all) => (all[id] ? { ...all, [id]: change(all[id]) } : all));
    setLive((all) => ({ ...all, [id]: { ...start, assistantId: null, text: '', thinking: false, trimmed: false } }));
    let text = '';
    const onEvent = (event: ChatStreamEvent) => {
      if (event.type === 'start') {
        patch((l) => ({ ...l, assistantId: event.assistantMessageId, trimmed: event.trimmed }));
        void refresh(id);
      } else if (event.type === 'thinking') {
        patch((l) => (l.thinking ? l : { ...l, thinking: true }));
      } else if (event.type === 'text') {
        text += event.text;
        // Fast models send dozens of pieces a second; draw at most once per frame.
        frame.current[id] ??= requestAnimationFrame(() => { delete frame.current[id]; patch((l) => ({ ...l, text, thinking: false })); });
      }
    };
    try {
      await streamReply(path, org.id, body, onEvent);
      await refresh(id);
      void queryClient.invalidateQueries({ queryKey: ['org', org.id, '/billing/credits'] });
    } finally {
      setLive(({ [id]: _, ...rest }) => rest);
    }
  }, [org.id, queryClient, refresh]);

  const create = (folderId: string | null) => api<ConversationItem>('/chat/conversations', { method: 'POST', body: { folderId }, org: org.id });

  const send = (id: string, leafId: string | null, { modelId, content, attachments, parentId }: SendInput) =>
    run(id, `/chat/conversations/${id}/messages`, { modelId, content, attachmentIds: attachments.map((a) => a.id), ...(parentId !== undefined && { parentId }) },
      { question: { content, attachments }, parentId: parentId === undefined ? leafId : parentId });

  const regenerate = (id: string, message: { id: string; parentId: string | null }, modelId: string) =>
    run(id, `/chat/conversations/${id}/messages/${message.id}/regenerate`, { modelId }, { question: null, parentId: message.parentId });

  const stop = (id: string) => api(`/chat/conversations/${id}/stop`, { method: 'POST', org: org.id });

  return { live, create, send, regenerate, stop, refresh };
}
