import type { ErrorCode } from '@omniai/shared';

export class ApiError extends Error {
  constructor(readonly code: ErrorCode | 'NETWORK', readonly details?: unknown, readonly requestId?: string) {
    super(code);
  }
}

type Options = { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown; org?: string };

/** Every browser call goes through here. Failures always arrive as an ApiError with a translatable code. */
export async function api<T = void>(path: string, { method = 'GET', body, org }: Options = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(org && { 'x-organization-id': org }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('NETWORK');
  }
  if (!res.ok) {
    const json = (await res.json().catch(() => null)) as { error?: { code: ErrorCode; details?: unknown; requestId?: string } } | null;
    // Email was switched on while this person was at work. Only the email settings stay open, so that they can be repaired.
    if (json?.error?.code === 'EMAIL_NOT_CONFIRMED' && !/^\/(verify-email|admin\/email)/.test(location.pathname)) location.assign(`/verify-email?next=${encodeURIComponent(location.pathname + location.search)}`);
    throw new ApiError(json?.error?.code ?? 'SERVICE_UNAVAILABLE', json?.error?.details, json?.error?.requestId);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}
