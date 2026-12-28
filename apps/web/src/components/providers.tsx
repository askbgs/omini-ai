'use client';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { ToastProvider } from './ui/toast';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    // A session that ended elsewhere: go to the login page and come back afterwards.
    const onError = (error: unknown) => {
      if (error instanceof ApiError && error.code === 'UNAUTHENTICATED' && !/^\/(login|share)/.test(location.pathname)) {
        location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
      }
    };
    return new QueryClient({
      queryCache: new QueryCache({ onError }),
      mutationCache: new MutationCache({ onError }),
      defaultOptions: {
        queries: { staleTime: 30_000, retry: (n, e) => n < 2 && e instanceof ApiError && ['NETWORK', 'SERVICE_UNAVAILABLE', 'INTERNAL'].includes(e.code) },
      },
    });
  });
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
}
