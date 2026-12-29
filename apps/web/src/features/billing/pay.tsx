'use client';
import type { PaddlePage as Settings } from '@omniai/shared';
import { LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LegalLinks } from '@/components/legal-links';
import { Logo } from '@/components/logo';
import { Button, ErrorNote } from '@/components/ui';
import { api } from '@/lib/api';

interface PaddleJs {
  Environment: { set: (e: 'sandbox') => void };
  Initialize: (o: { token: string; eventCallback: (e: { name?: string }) => void }) => void;
  Checkout: { open: (o: { transactionId: string; customer?: { email: string }; settings: Record<string, unknown> }) => void };
}
declare global { interface Window { Paddle?: PaddleJs } }

interface Order { invoiceId: string; email: string }
/** So that this page knows the way back. It is only a convenience: without it, everything still works. */
export function rememberOrder(transaction: string, order: Order) { try { sessionStorage.setItem(`pay:${transaction}`, JSON.stringify(order)); } catch { /* storage is off */ } }
function recall(transaction: string): Order | null { try { return JSON.parse(sessionStorage.getItem(`pay:${transaction}`) ?? 'null') as Order | null; } catch { return null; } }

const load = (src: string) => new Promise<PaddleJs>((resolve, reject) => {
  if (window.Paddle) return resolve(window.Paddle);
  const s = document.createElement('script');
  s.src = src; s.async = true;
  s.onload = () => (window.Paddle ? resolve(window.Paddle) : reject(new Error('Paddle did not start')));
  s.onerror = () => { s.remove(); reject(new Error('Paddle could not be loaded')); };
  document.head.append(s);
});

type State = 'opening' | 'open' | 'paid' | 'closed' | 'missing' | 'failed' | { error: unknown };

export function PaddlePage({ script }: { script: string }) {
  const t = useTranslations();
  const [state, setState] = useState<State>('opening');
  const paddle = useRef<PaddleJs | null>(null), started = useRef(false);

  const open = useCallback(async () => {
    const transactionId = new URLSearchParams(location.search).get('_ptxn');
    if (!transactionId) return setState('missing');
    setState('opening');
    const order = recall(transactionId);
    try {
      if (!paddle.current) {
        const settings = await api<Settings>('/billing/paddle'), js = await load(script).catch(() => null);
        if (!js) return setState('failed');
        if (settings.test) js.Environment.set('sandbox');
        let paid = false;
        js.Initialize({ token: settings.token, eventCallback: ({ name }) => {
          if (name === 'checkout.loaded') setState('open');
          else if (name === 'checkout.completed') { paid = true; setState('paid'); location.assign(order ? `/billing/invoices/${encodeURIComponent(order.invoiceId)}?paid=1` : '/billing'); }
          else if (name === 'checkout.closed' && !paid) setState('closed');
          else if (name === 'checkout.error') setState('failed');
        } });
        paddle.current = js;
      }
      paddle.current.Checkout.open({ transactionId, ...(order && { customer: { email: order.email } }), settings: { displayMode: 'overlay', theme: 'light', locale: 'en', showAddDiscounts: false } });
    } catch (error) { setState({ error }); }
  }, [script]);
  useEffect(() => { if (!started.current) { started.current = true; void open(); } }, [open]);

  const text = typeof state === 'string' ? state : null;
  return (
    <div className="min-h-dvh">
      <header className="flex h-16 items-center border-b px-5 sm:px-8"><Link href="/"><Logo /></Link></header>
      <main className="mx-auto max-w-xl px-5 py-16">
        {(text === 'opening' || text === 'open' || text === 'paid') && <p role="status" className="flex items-center gap-3 text-lg font-medium"><LoaderCircle className="size-6 shrink-0 animate-spin text-accent" />{t(`pay.${text}`)}</p>}
        {text === 'closed' && <><h1 className="text-3xl font-extrabold tracking-tight">{t('pay.closedTitle')}</h1><p className="mt-3 text-muted">{t('pay.closedBody')}</p><div className="mt-6 flex flex-wrap gap-2"><Button onClick={() => void open()}>{t('pay.again')}</Button><Button asChild variant="secondary"><Link href="/billing/plans">{t('billing.plansAndCredits')}</Link></Button></div></>}
        {text === 'missing' && <><h1 className="text-3xl font-extrabold tracking-tight">{t('pay.missingTitle')}</h1><Button asChild className="mt-6"><Link href="/billing">{t('nav.billing')}</Link></Button></>}
        {text === 'failed' && <><h1 className="text-3xl font-extrabold tracking-tight">{t('pay.failedTitle')}</h1><p className="mt-3 text-muted">{t('pay.failedBody')}</p><Button className="mt-6" onClick={() => location.reload()}>{t('common.retry')}</Button></>}
        {typeof state === 'object' && <ErrorNote error={state.error} onRetry={() => void open()} />}
        <LegalLinks className="mt-14 border-t pt-6" />
      </main>
    </div>
  );
}
