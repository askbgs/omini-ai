/** Tells the platform about an error in the page. Quiet, and at most a few times for each page load. */
const sent = new Set<string>();
export function reportError(error: unknown) {
  const e = error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'unknown');
  // Not ours: extensions, a connection that was cut, a request the person broke off, and answers of the API, which it knows itself.
  if (/extension:\/\//.test(e.stack ?? '') || e.name === 'AbortError' || e.name === 'ApiError' || /Failed to fetch|Load failed|NetworkError|ResizeObserver/.test(e.message)) return;
  const key = `${e.name}${e.message}`;
  if (sent.size >= 5 || sent.has(key)) return;
  sent.add(key);
  void fetch('/api/v1/client-errors', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: e.name, message: (e.message || 'unknown').slice(0, 2000), stack: e.stack?.slice(0, 8000), place: location.pathname }) }).catch(() => undefined);
}
