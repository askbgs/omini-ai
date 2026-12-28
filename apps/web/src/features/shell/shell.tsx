'use client';
import { LOCALES, organizationSchema, type CreditBalance, type NotificationItem, type OrganizationInput } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, ChevronsUpDown, CircleUserRound, Languages, LogOut, Menu, Moon, Plus, Search, Sparkles, Sun, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Dialog as DialogPrimitive, DropdownMenu as Menu_ } from 'radix-ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LANGUAGE_NAMES, useSwitchLanguage } from '@/components/language';
import { Logo } from '@/components/logo';
import { Button, controlStyles, Dialog, ErrorNote, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { NAV } from '@/lib/nav';
import { menuBox, MenuItem } from '@/components/ui/menu';
import { useApiForm } from '@/lib/use-api-form';
import { cn, setCookie } from '@/lib/utils';
import { useOrgQuery, useWorkspace } from './workspace';

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations();
  const path = usePathname();
  return (
    <nav aria-label={t('nav.label')} className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {NAV.map(({ group, items }, i) => (
        <div key={i}>
          {group && <p className="mb-1 px-3 text-xs font-medium text-muted">{t(`nav.${group}`)}</p>}
          <ul className="space-y-0.5">
            {items.map(({ key, href, icon: Icon, phase }) => {
              const active = href === '/' ? path === '/' : path.startsWith(href);
              return (
                <li key={key}>
                  <Link
                    href={href as never} onClick={onNavigate} aria-current={active ? 'page' : undefined}
                    className={cn('flex min-h-10 items-center gap-3 rounded-xl px-3 py-1.5 text-sm font-medium', active ? 'bg-fill font-semibold text-on-fill' : 'text-muted hover:bg-raised hover:text-ink')}
                  >
                    <Icon className="size-[18px] shrink-0" />
                    <span className="min-w-0 flex-1">{t(`nav.${key}`)}</span>
                    {phase && <span className="text-xs font-normal whitespace-nowrap opacity-80">{t('common.phase', { n: phase })}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function WorkspaceMenu() {
  const t = useTranslations('header');
  const { me, org } = useWorkspace();
  const [creating, setCreating] = useState(false);
  const router = useRouter();
  const open = (id: string) => { setCookie('org', id); router.push('/'); router.refresh(); };
  return (
    <>
      <Menu_.Root>
        <Menu_.Trigger className="flex min-h-10 min-w-0 items-center gap-2 rounded-xl bg-panel px-3.5 text-sm font-semibold hover:bg-raised" aria-label={`${t('workspace')}: ${org.name}`}>
          <span className="truncate sm:max-w-44">{org.name}</span><ChevronsUpDown className="size-3.5 shrink-0 text-muted" />
        </Menu_.Trigger>
        <Menu_.Portal>
          <Menu_.Content align="start" sideOffset={6} className={menuBox}>
            {me.organizations.map((o) => (
              <MenuItem key={o.id} onSelect={() => open(o.id)}>
                <span className="flex-1 truncate">{o.name}</span>{o.id === org.id && <Check className="text-accent" />}
              </MenuItem>
            ))}
            <Menu_.Separator className="my-1.5 border-t" />
            <MenuItem onSelect={() => setCreating(true)}><Plus />{t('newWorkspace')}</MenuItem>
          </Menu_.Content>
        </Menu_.Portal>
      </Menu_.Root>
      <Dialog open={creating} onOpenChange={setCreating} title={t('newWorkspace')}><NewWorkspaceForm onCreated={(id) => { setCreating(false); open(id); }} /></Dialog>
    </>
  );
}

export function NewWorkspaceForm({ onCreated }: { onCreated: (id: string) => void }) {
  const t = useTranslations('header');
  const form = useApiForm<OrganizationInput, { id: string }>({
    schema: organizationSchema, defaultValues: { name: '' },
    submit: (body) => api('/organizations', { method: 'POST', body }), onSuccess: ({ id }) => onCreated(id),
  });
  return (
    <form onSubmit={form.onSubmit} noValidate className="space-y-4">
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <Field label={t('workspaceName')} hint={t('newWorkspaceHint')} {...form.field('name')} />
      <Button type="submit" busy={form.mutation.isPending}>{t('createWorkspace')}</Button>
    </form>
  );
}

function PageSearch() {
  const t = useTranslations();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setOpen((o) => !o); } };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  const pages = NAV.flatMap((g) => g.items).filter((i) => t(`nav.${i.key}`).toLowerCase().includes(query.trim().toLowerCase()));
  const go = (href: string) => { setOpen(false); setQuery(''); router.push(href as never); };
  return (
    <>
      <Button variant="ghost" size="icon" aria-label={t('header.search')} title="Ctrl K" onClick={() => setOpen(true)}><Search className="size-[18px]!" /></Button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); setQuery(''); }} title={t('header.search')}>
        <form onSubmit={(e) => { e.preventDefault(); if (pages[0]) go(pages[0].href); }}>
          <input autoFocus aria-label={t('header.search')} className={controlStyles} value={query} onChange={(e) => setQuery(e.target.value)} />
        </form>
        <ul className="mt-3 space-y-0.5">
          {pages.map(({ key, href, icon: Icon }) => (
            <li key={key}><button type="button" onClick={() => go(href)} className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-raised"><Icon className="size-4 text-muted" />{t(`nav.${key}`)}</button></li>
          ))}
        </ul>
        {!pages.length && <p className="px-3 text-sm text-muted">{t('header.noResults', { query })}</p>}
      </Dialog>
    </>
  );
}

function Notifications() {
  const t = useTranslations();
  const format = useFormat();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ['notifications'], refetchInterval: 60_000,
    queryFn: () => api<{ items: NotificationItem[]; unread: number }>('/notifications'),
  });
  const markRead = useMutation({
    mutationFn: () => api('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const unread = data?.unread ?? 0;
  return (
    <Menu_.Root onOpenChange={(open) => { if (open) void queryClient.invalidateQueries({ queryKey: ['notifications'] }); else if (unread) markRead.mutate(); }}>
      <Menu_.Trigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread ? `${t('header.notifications')}, ${t('header.unread', { count: unread })}` : t('header.notifications')}>
          <Bell className="size-[18px]!" />{unread > 0 && <span className="absolute right-2 top-2 size-2 rounded-full bg-fill" />}
        </Button>
      </Menu_.Trigger>
      <Menu_.Portal>
        <Menu_.Content align="end" sideOffset={6} className={cn(menuBox, 'w-80')}>
          <Menu_.Label className="px-3 py-2 text-sm font-semibold">{t('header.notifications')}</Menu_.Label>
          {!data?.items.length && <p className="px-3 pb-3 text-sm text-muted">{t('header.noNotifications')}</p>}
          {data?.items.map((n) => (
            <div key={n.id} className="flex gap-2.5 px-3 py-2.5 text-sm">
              <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', !n.readAt && 'bg-fill')} />
              <div className="min-w-0"><p className="[overflow-wrap:anywhere]">{t(`notifications.${n.type}` as never, n.params as never)}</p>{n.params.run && <Menu_.Item asChild><Link href={`/workflows/runs?run=${n.params.run}`} className="font-medium text-accent underline-offset-4 hover:underline">{t('common.open')}</Link></Menu_.Item>}<p className="text-xs text-muted">{format.ago(n.createdAt)}</p></div>
            </div>
          ))}
        </Menu_.Content>
      </Menu_.Portal>
    </Menu_.Root>
  );
}

function AccountMenu() {
  const t = useTranslations('header');
  const locale = useLocale();
  const { me } = useWorkspace();
  const router = useRouter();
  const { switchTo } = useSwitchLanguage();
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const saveLocale = useMutation({ mutationFn: (l: string) => api('/users/me', { method: 'PATCH', body: { locale: l } }) });
  const logout = useMutation({ mutationFn: () => api('/auth/logout', { method: 'POST' }), onSuccess: () => location.assign('/login') });
  const toggleTheme = () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    setCookie('theme', next);
  };
  return (
    <Menu_.Root onOpenChange={() => setTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')}>
      <Menu_.Trigger asChild><Button variant="ghost" size="icon" aria-label={t('account')}><CircleUserRound className="size-5!" /></Button></Menu_.Trigger>
      <Menu_.Portal>
        <Menu_.Content align="end" sideOffset={6} className={menuBox}>
          <div className="px-3 py-2 text-sm"><p className="truncate font-semibold">{me.user.name}</p><p className="truncate text-muted">{me.user.email}</p></div>
          <Menu_.Separator className="my-1.5 border-t" />
          {LOCALES.map((l) => (
            <MenuItem key={l} lang={l} onSelect={() => { switchTo(l); saveLocale.mutate(l); }}>
              <Languages className="text-muted" /><span className="flex-1">{LANGUAGE_NAMES[l]}</span>{l === locale && <Check className="text-accent" />}
            </MenuItem>
          ))}
          <Menu_.Separator className="my-1.5 border-t" />
          {me.user.platformRole === 'ADMIN' && <MenuItem onSelect={() => router.push('/admin/ai')}><Sparkles className="text-muted" />{t('platform')}</MenuItem>}
          <MenuItem onSelect={toggleTheme}>{theme === 'light' ? <Moon className="text-muted" /> : <Sun className="text-muted" />}{t(theme === 'light' ? 'dark' : 'light')}</MenuItem>
          <MenuItem onSelect={() => logout.mutate()}><LogOut className="text-muted" />{t('logout')}</MenuItem>
        </Menu_.Content>
      </Menu_.Portal>
    </Menu_.Root>
  );
}

function CreditPill() {
  const t = useTranslations('header');
  const format = useFormat();
  const { data } = useOrgQuery<CreditBalance>('/billing/credits');
  if (!data) return null;
  return (
    <Link href="/billing" className="hidden min-h-10 items-center rounded-xl px-3 text-sm font-semibold tabular-nums text-accent hover:bg-raised md:flex">
      {t('credits', { amount: format.number(Math.floor(data.available * 10) / 10) })}
    </Link>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const { me, can } = useWorkspace();
  const [menuOpen, setMenuOpen] = useState(false);
  const path = usePathname();
  // Conversations scroll inside the page, with the text box always in view.
  const fullHeight = path.startsWith('/chat') || path === '/whatsapp' || /^\/workflows\/[0-9a-f-]{36}$/.test(path) || /^\/agents\/[0-9a-f-]{36}$/.test(path);
  const refreshed = useRef(false);
  useEffect(() => {
    if (!me.session.shouldRefresh || refreshed.current) return;
    refreshed.current = true;
    api('/auth/refresh', { method: 'POST' }).catch(() => undefined); // the next visit tries again
  }, [me.session.shouldRefresh]);

  return (
    <div className="min-h-dvh lg:pl-64">
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r bg-bg lg:flex">
        <Link href="/" className="flex h-16 items-center px-6"><Logo /></Link>
        <NavLinks />
      </aside>
      <header className="sticky top-0 z-40 flex h-16 items-center gap-1 border-b bg-bg px-3 sm:gap-2 sm:px-6">
        <DialogPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <DialogPrimitive.Trigger asChild><Button variant="ghost" size="icon" className="lg:hidden" aria-label={t('nav.open')}><Menu className="size-5!" /></Button></DialogPrimitive.Trigger>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 lg:hidden" />
            <DialogPrimitive.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r bg-panel lg:hidden">
              <DialogPrimitive.Title className="sr-only">{t('nav.label')}</DialogPrimitive.Title>
              <div className="flex h-16 items-center justify-between pl-6 pr-3"><Logo />
                <DialogPrimitive.Close asChild><Button variant="ghost" size="icon" aria-label={t('common.close')}><X /></Button></DialogPrimitive.Close>
              </div>
              <NavLinks onNavigate={() => setMenuOpen(false)} />
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
        <WorkspaceMenu />
        <div className="flex-1" />
        {can('billing.read') && <CreditPill />}
        <PageSearch />
        <Notifications />
        <AccountMenu />
      </header>
      <main className={fullHeight ? 'h-[calc(100dvh-4rem)]' : 'mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12'}>{children}</main>
    </div>
  );
}
