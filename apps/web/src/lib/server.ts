import 'server-only';
import { STAFF_CAN, type MeResponse, type PlatformPermission, type PlatformPublic, type PublicAgent, type PublicPrices } from '@omniai/shared';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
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

/** For pages of the administration. Everyone else finds no page here. */
export async function staffOnly(needs: PlatformPermission): Promise<MeResponse> {
  const me = await getMe();
  if (!me || !STAFF_CAN[me.user.platformRole].includes(needs)) notFound();
  return me;
}
export async function platform(): Promise<PlatformPublic | null> {
  const res = await fetch(`${process.env.API_INTERNAL_URL ?? 'http://localhost:4000'}/api/v1/platform`, { cache: 'no-store' }).catch(() => null);
  return res?.ok ? ((await res.json()) as PlatformPublic) : null;
}
export const publicAgent = cache(async (key: string): Promise<PublicAgent | null> => {
  const res = await fetch(`${process.env.API_INTERNAL_URL ?? 'http://localhost:4000'}/api/v1/public/agents/${encodeURIComponent(key)}`, { cache: 'no-store' });
  if (!res.ok && res.status !== 404) throw new Error(`shared agent: ${res.status}`);
  return res.ok ? ((await res.json()) as PublicAgent) : null;
});
export async function publicPrices(): Promise<PublicPrices | null> {
  const res = await fetch(`${process.env.API_INTERNAL_URL ?? 'http://localhost:4000'}/api/v1/billing/prices`, { cache: 'no-store' }).catch(() => null);
  return res?.ok ? ((await res.json()) as PublicPrices) : null;
}
