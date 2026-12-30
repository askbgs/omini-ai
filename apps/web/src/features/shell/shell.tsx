'use client';
import { FEATURES, LOCALES, organizationSchema, STAFF_CAN, type CreditBalance, type Feature, type NotificationItem, type OrganizationInput } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, ChevronsUpDown, CircleUserRound, Languages, ArrowLeft, LifeBuoy, LogOut, Megaphone, Menu, Moon, Plus, Search, ShieldCheck, Sun, X, type LucideIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Dialog as DialogPrimitive, DropdownMenu as Menu_ } from 'radix-ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSwitchLanguage } from '@/components/language';
import { LANGUAGE_NAMES } from '@/lib/languages';
import { Logo } from '@/components/logo';
import { Button, controlStyles, Dialog, EmptyState, ErrorNote, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { ADMIN_NAV, NAV } from '@/lib/nav';
import { menuBox, MenuItem } from '@/components/ui/menu';
import { useApiForm } from '@/lib/use-api-form';
import { cn, setCookie } from '@/lib/utils';
import { useOrgQuery, useWorkspace } from './workspace';

/** The pages of the part one is in: the workspace, or the administration of the platform. */
function usePages() {
  const t = useTranslations();
  const { me, org } = useWorkspace();
  const admin = usePathname().startsWith('/admin');
  const on = (key: string) => !(FEATURES as readonly string[]).includes(key) || org.features.includes(key as Feature);
  const groups: { title: string | null; items: { key: string; name: string; href: string; icon: LucideIcon }[] }[] = admin
    ? ADMIN_NAV.map((g) => ({ title: g.group && t(`adminNav.${g.group}`), items: g.items.filter((i) => STAFF_CAN[me.user.platformRole].includes(i.needs)).map((i) => ({ ...i, name: t(`adminNav.${i.key}`) })) }))
    : NAV.map((g) => ({ title: g.group && t(`nav.${g.group}`), items: g.items.filter((i) => on(i.key)).map((i) => ({ ...i, name: t(`nav.${i.key}`) })) }));
  return { admin, groups: groups.filter((g) => g.items.length) };
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations();
  const path = usePathname();
  const { groups } = usePages();
  return (
    <nav aria-label={t('nav.label')} className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {groups.map(({ title, items }, i) => (
        <div key={i}>
          {title && <p className="mb-1 px-3 text-xs font-medium text-muted">{title}</p>}
          <ul className="space-y-0.5">
            {items.map(({ key, name, href, icon: Icon }) => {
              const active = href === '/' || href === '/admin' ? path === href : path.startsWith(href);
              return (
                <li key={key}>
                  <Link
                    href={href as never} onClick={onNavigate} aria-current={active ? 'page' : undefined}
                    className={cn('flex min-h-10 items-center gap-3 rounded-xl px-3 py-1.5 text-sm font-medium', active ? 'bg-fill font-semibold text-on-fill' : 'text-muted hover:bg-raised hover:text-ink')}
                  >
                    <Icon className="size-[18px] shrink-0" />
                    <span className="min-w-0 flex-1">{name}</span>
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
  const { groups } = usePages();
  const pages = groups.flatMap((g) => g.items).filter((i) => i.name.toLowerCase().includes(query.trim().toLowerCase()));
  const go = (href: string) => { setOpen(false); setQuery(''); router.push(href as never); };
  return (
    <>
      <Button variant="ghost" size="icon" aria-label={t('header.search')} title="Ctrl K" onClick={() => setOpen(true)}><Search className="size-[18px]!" /></Button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); setQuery(''); }} title={t('header.search')}>
        <form onSubmit={(e) => { e.preventDefault(); if (pages[0]) go(pages[0].href); }}>
          <input autoFocus aria-label={t('header.search')} className={controlStyles} value={query} onChange={(e) => setQuery(e.target.value)} />
        </form>
        <ul className="mt-3 space-y-0.5">
          {pages.map(({ key, name, href, icon: Icon }) => (
            <li key={key}><button type="button" onClick={() => go(href)} className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-raised"><Icon className="size-4 text-muted" />{name}</button></li>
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
              <div className="min-w-0"><p className="[overflow-wrap:anywhere]">{t(`notifications.${n.type}` as never, n.params as never)}</p>{(n.params.run ?? n.params.href) && <Menu_.Item asChild><Link href={(n.params.href ?? `/workflows/runs?run=${n.params.run}`) as never} className="font-medium text-accent underline-offset-4 hover:underline">{t('common.open')}</Link></Menu_.Item>}<p className="text-xs text-muted">{format.ago(n.createdAt)}</p></div>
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
          {me.user.platformRole !== 'USER' && <MenuItem onSelect={() => router.push('/admin')}><ShieldCheck className="text-muted" />{t('platform')}</MenuItem>}
          <MenuItem onSelect={() => router.push('/help')}><LifeBuoy className="text-muted" />{t('help')}</MenuItem>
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

const BackToWorkspace = ({ onNavigate }: { onNavigate?: () => void }) => {
  const t = useTranslations('adminNav');
  return <Link href="/" onClick={onNavigate} className="mx-3 mb-1 flex min-h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium text-accent hover:bg-raised"><ArrowLeft className="size-[18px]" />{t('back')}</Link>;
};

/** A line from the people who run the platform. Closed once, it stays closed on this device until the text changes. */
function Announcement({ text }: { text: string }) {
  const t = useTranslations('common');
  const [open, setOpen] = useState(false);
  useEffect(() => { let read: string | null = null; try { read = localStorage.getItem('announcement'); } catch { /* private window */ } setOpen(read !== text); }, [text]);
  if (!open) return null;
  return <div role="status" className="flex items-start gap-3 bg-fill px-4 py-2.5 text-sm font-medium text-on-fill sm:px-8 print:hidden"><Megaphone aria-hidden className="mt-0.5 size-4 shrink-0" /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{text}</span><button type="button" aria-label={t('close')} className="-m-1.5 rounded-lg p-1.5 outline-on-fill hover:bg-on-fill/10" onClick={() => { setOpen(false); try { localStorage.setItem('announcement', text); } catch { /* private window */ } }}><X className="size-4" /></button></div>;
}

/** Stands in front of pages that cannot work: a suspended workspace, or a module that is switched off. The API refuses them as well. */
function Gate({ children }: { children: ReactNode }) {
  const t = useTranslations('gate');
  const { org } = useWorkspace();
  const path = usePathname();
  if (['/admin', '/help', '/settings/security'].some((p) => path.startsWith(p)) || path === '/settings') return children;
  const help = <Button asChild><Link href="/help">{t('help')}</Link></Button>;
  if (org.suspended) return <EmptyState title={t('suspendedTitle', { name: org.name })} body={t('suspendedBody')} action={help} />;
  const off = NAV.flatMap((g) => g.items).find((i) => i.href !== '/' && path.startsWith(i.href) && (FEATURES as readonly string[]).includes(i.key) && !org.features.includes(i.key as Feature));
  return off ? <EmptyState title={t('offTitle')} body={t('offBody')} action={help} /> : children;
}

export function Shell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const { me, org, can } = useWorkspace();
  const { admin } = usePages();
  const [menuOpen, setMenuOpen] = useState(false);
  const path = usePathname();
  // Conversations scroll inside the page, with the text box always in view.
  const fullHeight = path.startsWith('/chat') || path === '/whatsapp' || path === '/assistant' || /^\/workflows\/[0-9a-f-]{36}$/.test(path) || /^\/agents\/[0-9a-f-]{36}$/.test(path);
  const refreshed = useRef(false);
  useEffect(() => {
    if (!me.session.shouldRefresh || refreshed.current) return;
    refreshed.current = true;
    api('/auth/refresh', { method: 'POST' }).catch(() => undefined); // the next visit tries again
  }, [me.session.shouldRefresh]);

  return (
    <div className="min-h-dvh lg:pl-64">
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r bg-bg lg:flex print:hidden">
        <Link href={admin ? '/admin' : '/'} className="flex h-16 items-center px-6"><Logo /></Link>
        {admin && <BackToWorkspace />}
        <NavLinks />
      </aside>
      <header className="sticky top-0 z-40 flex h-16 items-center gap-1 border-b bg-bg px-3 sm:gap-2 sm:px-6 print:hidden">
        <DialogPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <DialogPrimitive.Trigger asChild><Button variant="ghost" size="icon" className="lg:hidden" aria-label={t('nav.open')}><Menu className="size-5!" /></Button></DialogPrimitive.Trigger>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 lg:hidden" />
            <DialogPrimitive.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r bg-panel lg:hidden">
              <DialogPrimitive.Title className="sr-only">{t('nav.label')}</DialogPrimitive.Title>
              <div className="flex h-16 items-center justify-between pl-6 pr-3"><Logo />
                <DialogPrimitive.Close asChild><Button variant="ghost" size="icon" aria-label={t('common.close')}><X /></Button></DialogPrimitive.Close>
              </div>
              {admin && <BackToWorkspace onNavigate={() => setMenuOpen(false)} />}
              <NavLinks onNavigate={() => setMenuOpen(false)} />
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
        {admin ? <span className="truncate px-1 text-sm font-semibold">{t('adminNav.title')}</span> : <WorkspaceMenu />}
        <div className="flex-1" />
        {!admin && !org.suspended && can('billing.read') && <CreditPill />}
        <PageSearch />
        <Notifications />
        <AccountMenu />
      </header>
      {me.announcement && <Announcement key={me.announcement} text={me.announcement} />}
      <main className={fullHeight ? 'h-[calc(100dvh-4rem)]' : 'mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12 print:p-0'}><Gate>{children}</Gate></main>
    </div>
  );
}
