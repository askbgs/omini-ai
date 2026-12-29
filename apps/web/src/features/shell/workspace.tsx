'use client';
import type { MeResponse, Permission } from '@omniai/shared';
import { useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { createContext, useContext, type ReactNode } from 'react';
import { api } from '@/lib/api';

export interface Workspace {
  me: MeResponse;
  org: MeResponse['organizations'][number];
  can: (permission: Permission) => boolean;
}

const Context = createContext<Workspace | null>(null);

/** The right counts only while the module is switched on. */
const MODULE: Partial<Record<string, MeResponse['organizations'][number]['features'][number]>> = { chat: 'chat', agents: 'agents', knowledge: 'knowledge', whatsapp: 'whatsapp', workflows: 'workflows', assistant: 'assistant' };

export function WorkspaceProvider({ me, org, children }: { me: MeResponse; org: Workspace['org']; children: ReactNode }) {
  return <Context value={{ me, org, can: (p) => { const m = MODULE[p.split('.')[0]!]; return org.permissions.includes(p) && (!m || org.features.includes(m)); } }}>{children}</Context>;
}

export function useWorkspace(): Workspace {
  const value = useContext(Context);
  if (!value) throw new Error('useWorkspace needs a WorkspaceProvider');
  return value;
}

/** Workspace data. The workspace id is part of the cache key, so switching never shows another tenant's data. */
/** Takes something that was deleted off a list we already have, so that it does not show for a moment until the list is read again. */
export function useDropFrom() {
  const { org } = useWorkspace(), client = useQueryClient();
  return (path: string, id: string) => client.setQueryData<{ id: string }[]>(['org', org.id, path], (list) => (Array.isArray(list) ? list.filter((x) => x.id !== id) : list));
}

export function useOrgQuery<T>(path: string, options?: Omit<UseQueryOptions<T>, 'queryKey' | 'queryFn'>) {
  const { org } = useWorkspace();
  return useQuery<T>({ queryKey: ['org', org.id, path], queryFn: () => api<T>(path, { org: org.id }), ...options });
}
