'use client';
import type { PublicForm as Form } from '@omniai/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Button, ErrorNote, Skeleton } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { Question } from './question';

/** What customers see. No account, no menu, only the questions. */
export function PublicForm({ token }: { token: string }) {
  const t = useTranslations('wf');
  const { data, error, refetch } = useQuery({ queryKey: ['form', token], queryFn: () => api<Form>(`/forms/${encodeURIComponent(token)}`), refetchOnWindowFocus: false, staleTime: Infinity, retry: false });
  const [values, setValues] = useState<Record<string, string>>({});
  const trap = useRef<HTMLInputElement>(null), thanks = useRef<HTMLHeadingElement>(null);
  const send = useMutation({ mutationFn: () => api(`/forms/${encodeURIComponent(token)}`, { method: 'POST', body: { values, website: trap.current?.value ?? '' } }) });
  useEffect(() => { if (send.isSuccess) thanks.current?.focus(); }, [send.isSuccess]);
  const wrong = send.error instanceof ApiError && send.error.code === 'VALIDATION_FAILED' && Array.isArray(send.error.details) ? (send.error.details as { field: string; message: string }[]) : [];
  return (
    <main className="mx-auto min-h-dvh max-w-xl px-5 py-10 sm:py-16">
      {!data && !error && <Skeleton className="h-80 rounded-3xl" />}
      {error && (error instanceof ApiError && error.code === 'NOT_FOUND' ? <h1 className="text-2xl font-bold tracking-tight">{t('formGone')}</h1> : <ErrorNote error={error} onRetry={() => void refetch()} />)}
      {data && (send.isSuccess ? (
        <div className="space-y-6"><h1 ref={thanks} tabIndex={-1} className="whitespace-pre-wrap text-3xl font-extrabold tracking-tight outline-none [overflow-wrap:anywhere]">{data.thanks || t('formThanks')}</h1><Button variant="secondary" onClick={() => { setValues({}); send.reset(); }}>{t('formAgain')}</Button></div>
      ) : (
        <form method="post" noValidate className="space-y-6" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
          <header><h1 className="text-3xl font-extrabold tracking-tight [overflow-wrap:anywhere] sm:text-4xl">{data.title}</h1>{data.intro && <p className="mt-3 whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{data.intro}</p>}</header>
          {send.error && <ErrorNote error={send.error} />}
          {data.fields.map((f) => <Question key={f.key} field={f} value={values[f.key] ?? ''} onChange={(x) => setValues((all) => ({ ...all, [f.key]: x }))} error={wrong.find((w) => w.field === f.key)?.message} />)}
          <div aria-hidden className="absolute -left-[9999px]"><input ref={trap} type="text" name="website" tabIndex={-1} autoComplete="off" /></div>
          <Button type="submit" busy={send.isPending} className="w-full sm:w-auto">{data.button || t('formSend')}</Button>
        </form>
      ))}
    </main>
  );
}
