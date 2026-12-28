import type { ErrorCode } from '@omniai/shared';
import { ApiError } from './api';

/** Posts something that answers with a stream (a chat message, an agent run) and hands each event to `onEvent`. Throws an ApiError if the reply never started. */
export async function streamReply<E>(path: string, org: string, body: unknown, onEvent: (event: E) => void): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-organization-id': org }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError('NETWORK');
  }
  if (!res.ok || !res.body) {
    const json = (await res.json().catch(() => null)) as { error?: { code: ErrorCode; details?: unknown } } | null;
    throw new ApiError(json?.error?.code ?? 'SERVICE_UNAVAILABLE', json?.error?.details);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  while (true) {
    // A lost connection is not an error: the server finishes the reply and the page reloads it.
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done) return;
    buffer += value;
    const parts = buffer.split('\n\n');
    buffer = parts.pop()!;
    for (const part of parts) if (part.startsWith('data: ')) onEvent(JSON.parse(part.slice(6)) as E);
  }
}
