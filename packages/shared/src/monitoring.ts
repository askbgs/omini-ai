import { z } from 'zod';

/** Trouble the platform notices by itself. */
export const INCIDENTS = ['queues', 'api', 'ai', 'ledger', 'backup', 'connections'] as const;
export type IncidentKind = (typeof INCIDENTS)[number];

/** What a browser tells about an error. No text of the page, no address behind the question mark. */
export const clientErrorSchema = z.object({
  service: z.enum(['web', 'browser']).default('browser'), name: z.string().trim().min(1).max(80).catch('Error'), message: z.string().trim().min(1).max(2000),
  stack: z.string().max(8000).nullish(), place: z.string().max(300).nullish().transform((p) => p?.split(/[?#]/)[0] ?? null),
});
export const errorListSchema = z.object({ state: z.enum(['open', 'solved']).default('open') });

export interface ErrorItem { id: string; service: 'api' | 'worker' | 'web' | 'browser'; name: string; message: string; stack: string | null; place: string | null; requestId: string | null; count: number; firstSeen: string; lastSeen: string; solvedAt: string | null }
export interface IncidentItem { id: string; what: IncidentKind; detail: Record<string, string | number>; openedAt: string; closedAt: string | null }
export interface BackupItem { key: string; at: string; bytes: number; tables: number }
/** What the worker writes down about backups. `error` is about the last attempt. */
export interface BackupState { items: BackupItem[]; error: { at: string; message: string } | null }
export const BACKUP_SETTING = 'backups';

export interface AdminHealth {
  incidents: IncidentItem[]; version: string | null; storage: boolean; backup: BackupItem | null; backupError: BackupState['error'];
  /** Milliseconds are upper limits: 95% of the answers were at least this fast. */
  api: { requests: number; failed: number; p50: number | null; p95: number | null; hours: { at: string; requests: number; failed: number; p95: number | null }[]; slowest: { route: string; requests: number; failed: number; p95: number }[] };
  ai: { model: string; requests: number; failed: number; firstWordMs: number | null; p95Ms: number }[];
  workflows: { runs: number; failed: number; p50Sec: number | null; p95Sec: number | null };
  database: { bytes: number; connections: number; maxConnections: number; tables: { name: string; bytes: number }[] };
}
