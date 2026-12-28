'use client';
import type { WaNumberItem, WaTemplateItem } from '@omniai/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { ApiError } from '@/lib/api';

export const useNumbers = () => useOrgQuery<WaNumberItem[]>('/whatsapp/numbers', { enabled: useWorkspace().can('whatsapp.use') });
export const useTemplates = (enabled = true) => useOrgQuery<WaTemplateItem[]>('/whatsapp/templates', { enabled });
export const useWaReload = () => { const c = useQueryClient(); const { org } = useWorkspace(); return () => c.invalidateQueries({ queryKey: ['org', org.id] }); };
/** What Meta itself said, for the cases our own words cannot cover. */
export const metaWords = (error: unknown): string | null => {
  const details = error instanceof ApiError && Array.isArray(error.details) ? (error.details as { field: string; message: string }[]) : [];
  return details.find((d) => d.field === 'meta')?.message ?? null;
};
export const fillBlanks = (body: string, params: string[]) => body.replace(/\{\{(\d+)\}\}/g, (blank, i: string) => params[Number(i) - 1]?.trim() || blank);
export const shownPhone = (c: { phone: string | null; username: string | null }) => (c.phone ? `+${c.phone}` : c.username ? `@${c.username}` : '');
