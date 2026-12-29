'use client';
import { FEATURE_MODES, FEATURES, type AdminWorkspace, type Feature, type PlatformSettings } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, CheckRow, controlStyles, ErrorNote, Field, PageTitle, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

export function SystemAdmin() {
  const t = useTranslations('adminSystem');
  const { data, error, refetch } = useQuery({ queryKey: ['admin', 'platform'], queryFn: () => api<PlatformSettings>('/admin/platform'), staleTime: Infinity, refetchOnWindowFocus: false });
  return <><PageTitle>{t('title')}</PageTitle>{error && <ErrorNote error={error} onRetry={() => void refetch()} />}{!data && !error && <Skeleton className="h-96 rounded-3xl" />}{data && <Form start={data} />}</>;
}
function Form({ start }: { start: PlatformSettings }) {
  const t = useTranslations('adminSystem');
  const nav = useTranslations('nav');
  const common = useTranslations('common');
  const toast = useToast();
  const router = useRouter();
  const client = useQueryClient();
  const { me } = useWorkspace();
  const [v, setV] = useState(start);
  const save = useMutation({ mutationFn: () => api('/admin/platform', { method: 'PUT', body: v }), onSuccess: async () => { toast(common('saved')); await client.invalidateQueries({ queryKey: ['admin'] }); router.refresh(); } });
  const flag = (f: Feature) => v.features[f] ?? { mode: 'ON' as const, workspaces: [] };
  const set = (change: Partial<PlatformSettings>) => { setV((x) => ({ ...x, ...change })); save.reset(); };
  const say = (change: Partial<PlatformSettings['announcement']>) => set({ announcement: { ...v.announcement, ...change } });
  return (
    <form method="post" noValidate onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-4">
      <Card title={t('features')}>
        <p className="-mt-2 mb-4 max-w-prose text-sm text-muted">{t('featuresBody')}</p>
        <ul className="divide-y">{FEATURES.map((f) => (
          <li key={f} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-3"><span className="text-sm font-semibold">{nav(f)}</span>
              <select aria-label={nav(f)} value={flag(f).mode} onChange={(e) => set({ features: { ...v.features, [f]: { ...flag(f), mode: e.target.value as 'ON' } } })} className={cn(controlStyles, 'w-56')}>{FEATURE_MODES.map((m) => <option key={m} value={m}>{t(`mode.${m}`)}</option>)}</select>
            </div>
            {flag(f).mode === 'SOME' && <Chosen ids={flag(f).workspaces} onChange={(workspaces) => set({ features: { ...v.features, [f]: { mode: 'SOME', workspaces } } })} />}
          </li>
        ))}</ul>
      </Card>
      <Card title={t('access')}>
        <div className="-mx-3">
          <CheckRow title={t('registration')} body={t('registrationBody')} checked={v.registration} onChange={(e) => set({ registration: e.target.checked })} />
          <CheckRow title={t('staffTwoStep')} body={me.user.twoStep || v.staffTwoStep ? t('staffTwoStepBody') : <>{t('staffTwoStepFirst')} <Link href="/settings/security" className="font-medium text-accent underline underline-offset-4">{t('toSecurity')}</Link></>} checked={v.staffTwoStep} disabled={!me.user.twoStep && !v.staffTwoStep} onChange={(e) => set({ staffTwoStep: e.target.checked })} />
        </div>
      </Card>
      <Card title={t('announcement')}>
        <p className="-mt-2 mb-4 max-w-prose text-sm text-muted">{t('announcementBody')}</p>
        <div className="space-y-4">{(['en', 'ta', 'si'] as const).map((l) => <Field key={l} lang={l} label={{ en: 'English', ta: 'தமிழ்', si: 'සිංහල' }[l]} maxLength={300} value={v.announcement[l]} onChange={(e) => say({ [l]: e.target.value })} />)}</div>
        <div className="-mx-3 mt-3"><CheckRow title={t('announcementOn')} checked={v.announcement.on} disabled={!v.announcement.en && !v.announcement.ta && !v.announcement.si} onChange={(e) => say({ on: e.target.checked })} /></div>
      </Card>
      {save.error && <ErrorNote error={save.error} />}
      <Button type="submit" busy={save.isPending}>{common('save')}</Button>
    </form>
  );
}
function Chosen({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const t = useTranslations('adminSystem');
  const [q, setQ] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const found = useQuery({ queryKey: ['admin', 'pick', q], enabled: q.trim().length > 1, queryFn: () => api<AdminWorkspace[]>(`/admin/billing/workspaces?q=${encodeURIComponent(q.trim())}`) });
  const known = useQuery({ queryKey: ['admin', 'names', ...ids], enabled: ids.some((i) => !names[i]), queryFn: async () => Object.fromEntries(await Promise.all(ids.map(async (i) => [i, (await api<{ name: string }>(`/admin/workspaces/${i}`).catch(() => ({ name: '?' }))).name] as const))) });
  return (
    <div className="mt-3 rounded-2xl bg-raised p-3">
      <ul className="flex flex-wrap gap-2">{ids.map((i) => { const name = names[i] ?? known.data?.[i] ?? '…'; return <li key={i} className="flex items-center gap-1 rounded-full bg-bg py-1 pl-3 pr-1 text-sm">{name}<button type="button" aria-label={t('takeOut', { name })} onClick={() => onChange(ids.filter((x) => x !== i))} className="rounded-full p-1.5 hover:bg-raised"><X className="size-3.5" /></button></li>; })}</ul>
      <input type="search" aria-label={t('addWorkspace')} placeholder={t('addWorkspace')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} className={cn(controlStyles, ids.length > 0 && 'mt-3')} />
      {q.trim().length > 1 && <ul className="mt-2">{found.data?.filter((w) => !ids.includes(w.id)).slice(0, 6).map((w) => <li key={w.id}><button type="button" onClick={() => { setNames((n) => ({ ...n, [w.id]: w.name })); onChange([...ids, w.id]); setQ(''); }} className="w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-bg">{w.name} <span className="text-muted">{w.owner}</span></button></li>)}</ul>}
    </div>
  );
}
