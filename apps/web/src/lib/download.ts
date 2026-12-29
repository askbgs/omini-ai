import { ApiError } from './api';

/** Lets the browser save a text that is already here. */
export function save(name: string, content: string | Blob, type = 'text/plain') {
  const url = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type }) : content), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** A file from the API. A plain link could not say which workspace is meant. */
export async function download(path: string, name: string, org?: string) {
  const res = await fetch(`/api/v1${path}`, { headers: org ? { 'x-organization-id': org } : {} }).catch(() => { throw new ApiError('NETWORK'); });
  if (!res.ok) throw new ApiError(((await res.json().catch(() => null)) as { error?: { code: 'INTERNAL' } } | null)?.error?.code ?? 'SERVICE_UNAVAILABLE');
  save(name, await res.blob());
}
