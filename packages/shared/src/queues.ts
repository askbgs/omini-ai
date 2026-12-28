import type { EmailMessage } from './emails.js';

export const QUEUES = { email: 'email', maintenance: 'maintenance', deadLetter: 'dead-letter' } as const;

/** One id follows a request from the API into the worker logs. */
export type EmailJob = EmailMessage & { requestId: string };

export const JOB_DEFAULTS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: true,
  removeOnFail: true, // the worker copies exhausted jobs to the dead-letter queue first
} as const;
