import type { Instrumentation } from 'next';

/** Errors while a page is made on the server. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const e = error as Error;
  await fetch(`${process.env.API_INTERNAL_URL ?? 'http://localhost:4000'}/api/v1/client-errors`, {
    method: 'POST', signal: AbortSignal.timeout(3000), headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ service: 'web', name: e.name ?? 'Error', message: (e.message || 'unknown').slice(0, 2000), stack: e.stack?.slice(0, 8000), place: `${request.method} ${context.routePath}` }),
  }).catch(() => undefined);
};
