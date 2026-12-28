import 'server-only';
import type { MeResponse } from '@omniai/shared';
import { cookies } from 'next/headers';
import { cache } from 'react';

/** The signed-in user during server rendering, or null. Throws if the API is unreachable. */
export const getMe = cache(async (): Promise<MeResponse | null> => {
  const cookie = (await cookies()).toString();
  if (!cookie) return null;
  const res = await fetch(`${process.env.API_INTERNAL_URL ?? 'http://localhost:4000'}/api/v1/auth/me`, { headers: { cookie }, cache: 'no-store' });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error(`auth/me returned ${res.status}`);
  return (await res.json()) as MeResponse;
});
