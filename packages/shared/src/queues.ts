import type { EmailMessage } from './emails.js';

export const QUEUES = { email: 'email', maintenance: 'maintenance', knowledge: 'knowledge', media: 'media', deadLetter: 'dead-letter' } as const;

/** One id follows a request from the API into the worker logs. */
export type EmailJob = EmailMessage & { requestId: string };

/** Reads (websites), splits and embeds one document. An older revision than the document's own is skipped. */
export interface KnowledgeJob { organizationId: string; documentId: string; revision: number; requestId: string }

/** `start` asks the provider, `check` looks after a running video. */
export interface MediaJob { organizationId: string; generationId: string; requestId: string }

export const JOB_DEFAULTS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: true,
  removeOnFail: true, // the worker copies exhausted jobs to the dead-letter queue first
} as const;
