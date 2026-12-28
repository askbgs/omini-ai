'use client';
import { MAX_FILE_BYTES, type GenerationItem, type MediaAssetItem, type MediaKind, type MediaSetup, type Page } from '@omniai/shared';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue } from 'react';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';

export const useSetup = () => { const { can } = useWorkspace(); return useOrgQuery<MediaSetup>('/media/setup', { staleTime: 5 * 60_000, enabled: can('media.use') }); };
export const useMediaReload = () => { const c = useQueryClient(); const { org } = useWorkspace(); return () => c.invalidateQueries({ queryKey: ['org', org.id] }); };
export const isActive = (g: GenerationItem) => g.status === 'QUEUED' || g.status === 'SUBMITTING' || g.status === 'RUNNING';

/** The history of one studio. Looks again every few seconds while something is being made. */
export function useGenerations(kind: MediaKind) {
  const { org } = useWorkspace();
  return useInfiniteQuery({
    queryKey: ['org', org.id, 'generations', kind], initialPageParam: '',
    queryFn: ({ pageParam }) => api<Page<GenerationItem>>(`/${kind === 'IMAGE' ? 'images' : 'videos'}?limit=12${pageParam && `&cursor=${pageParam}`}`, { org: org.id }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.items.some(isActive)) ? (kind === 'IMAGE' ? 2000 : 5000) : false),
  });
}

/** What the current settings can cost at most, in credits. Null means the provider names no price. */
export function useEstimate(input: object | null) {
  const { org } = useWorkspace();
  const key = useDeferredValue(input && JSON.stringify(input));
  return useQuery({
    queryKey: ['org', org.id, 'estimate', key], enabled: !!key, staleTime: 5 * 60_000, placeholderData: (d) => d,
    queryFn: () => api<{ credits: number | null }>('/media/estimate', { method: 'POST', body: JSON.parse(key!), org: org.id }),
  });
}

export async function uploadPicture(org: string, file: File): Promise<MediaAssetItem> {
  if (file.size > MAX_FILE_BYTES) throw new ApiError('FILE_TOO_LARGE');
  const body = new FormData();
  body.append('file', file);
  const res = await fetch('/api/v1/media/uploads', { method: 'POST', body, headers: { 'x-organization-id': org } }).catch(() => { throw new ApiError('NETWORK'); });
  if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error?.code ?? 'SERVICE_UNAVAILABLE');
  return res.json();
}
