import type { EmailMessage } from './emails.js';

export const QUEUES = { email: 'email', maintenance: 'maintenance', knowledge: 'knowledge', media: 'media', whatsapp: 'whatsapp', workflows: 'workflows', assistant: 'assistant', billing: 'billing', deadLetter: 'dead-letter' } as const;

/** One id follows a request from the API into the worker logs. */
export type EmailJob = EmailMessage & { requestId: string };

/** Reads (websites), splits and embeds one document. An older revision than the document's own is skipped. */
export interface KnowledgeJob { organizationId: string; documentId: string; revision: number; requestId: string }

/** `start` asks the provider, `check` looks after a running video. */
export interface MediaJob { organizationId: string; generationId: string; requestId: string }

/** `event` works through one webhook call, `reply` answers a conversation, `sweep` picks up what was left behind. */
export type WhatsappJob = { eventId: string } | { organizationId: string; conversationId: string; messageId: string } | Record<string, never>;

/** Carries a run on from where it is, or looks after everything that is due. */
export type WorkflowJob = { organizationId: string; runId: string } | Record<string, never>;

/** `routineId` does one scheduled task of a personal assistant, `sweep` rings reminders and finds what is due. */
export type AssistantJob = { organizationId: string; routineId: string } | Record<string, never>;

export const JOB_DEFAULTS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: true,
  removeOnFail: true, // the worker copies exhausted jobs to the dead-letter queue first
} as const;
