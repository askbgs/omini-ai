import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export function setCookie(name: string, value: string) {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

/** Only same-site paths, so ?next= cannot send people to another website. */
export const safeNext = (next: string | string[] | undefined) =>
  typeof next === 'string' && /^\/(?![/\\])/.test(next) ? next : '/';
