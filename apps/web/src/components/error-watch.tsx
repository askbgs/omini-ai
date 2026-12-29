'use client';
import { useEffect } from 'react';
import { reportError } from '@/lib/report-error';

/** Errors that no part of the page caught. */
export function ErrorWatch() {
  useEffect(() => {
    const failed = (e: ErrorEvent) => { if (e.error) reportError(e.error); }, dropped = (e: PromiseRejectionEvent) => reportError(e.reason);
    window.addEventListener('error', failed); window.addEventListener('unhandledrejection', dropped);
    return () => { window.removeEventListener('error', failed); window.removeEventListener('unhandledrejection', dropped); };
  }, []);
  return null;
}
