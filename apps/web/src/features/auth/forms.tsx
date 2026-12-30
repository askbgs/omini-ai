'use client';
import {
  emailCodeSchema, forgotPasswordSchema, loginCodeSchema, loginSchema, registerSchema, resetPasswordSchema,
  type CodeSent, type ForgotPasswordInput, type InvitationPreview, type LoginInput, type MeResponse, type RegisterInput,
} from '@omniai/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Eye, EyeOff } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Button, ErrorNote, Field, Skeleton } from '@/components/ui';
import mark from '@/assets/google.svg';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';
import { setCookie } from '@/lib/utils';

const Title = ({ children }: { children: ReactNode }) => <h1 className="mb-7 text-3xl font-extrabold tracking-tight [overflow-wrap:anywhere]">{children}</h1>;
const TextLink = (props: ComponentProps<typeof Link>) => <Link {...props} className="font-medium text-accent underline-offset-4 hover:underline" />;
const withNext = (path: string, next: string) => (next === '/' ? path : `${path}?next=${encodeURIComponent(next)}`);

/** A full page load, so nothing cached from another account survives a change of user. */
async function enter(next: string) {
  const me = await api<MeResponse>('/auth/me');
  setCookie('locale', me.user.locale);
  location.assign(me.mustConfirmEmail ? withNext('/verify-email', next) : next);
}

export function PasswordField(props: Omit<ComponentProps<typeof Field>, 'trailing' | 'type'>) {
  const t = useTranslations('auth');
  const [visible, setVisible] = useState(false);
  return (
    <Field
      {...props} type={visible ? 'text' : 'password'}
      trailing={
        <Button variant="ghost" size="sm" className="px-2" aria-label={t(visible ? 'hidePassword' : 'showPassword')} onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff /> : <Eye />}
        </Button>
      }
    />
  );
}

/** A plain link, because Google's page takes over from here. */
function GoogleButton({ next }: { next: string }) {
  const t = useTranslations('auth'), locale = useLocale();
  return (
    <div className="mb-6">
      <Button asChild variant="secondary" className="w-full"><a href={`/api/v1/auth/google/start?locale=${locale}${next === '/' ? '' : `&next=${encodeURIComponent(next)}`}`}><Image src={mark} alt="" unoptimized className="size-5" />{t('google')}</a></Button>
      <p className="mt-3 text-sm text-muted"><Agree text="agree" /></p>
      <p className="mt-6 flex items-center gap-3 text-sm text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{t('or')}</p>
    </div>
  );
}
function Agree({ text }: { text: 'agree' | 'register.agree' }) {
  return useTranslations('auth').rich(text, { terms: (c) => <TextLink href="/terms">{c}</TextLink>, privacy: (c) => <TextLink href="/privacy">{c}</TextLink> });
}

/** The second step: a code from the app, or a recovery code. */
function LoginCode({ ticket, next, back }: { ticket: string; next: string; back: () => void }) {
  const t = useTranslations('auth');
  const form = useApiForm<{ ticket: string; code: string }>({ schema: loginCodeSchema as never, defaultValues: { ticket, code: '' }, submit: (body) => api('/auth/login/code', { method: 'POST', body }).then(() => enter(next)) });
  return (
    <>
      <Title>{t('code.title')}</Title>
      <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
        <p className="text-muted">{t('code.body')}</p>
        {form.mutation.error && <ErrorNote error={form.mutation.error} />}
        <Field label={t('code.label')} hint={t('code.hint')} autoFocus autoComplete="one-time-code" maxLength={20} className="[&_input]:text-xl [&_input]:font-semibold [&_input]:tracking-widest" {...form.field('code')} />
        <Button type="submit" className="w-full" busy={form.mutation.isPending || form.mutation.isSuccess}>{t('login.submit')}</Button>
      </form>
      <p className="mt-5 text-sm"><button type="button" onClick={back} className="font-medium text-accent underline-offset-4 hover:underline">{t('code.back')}</button></p>
    </>
  );
}

const PROBLEMS = ['GOOGLE_NOT_READY', 'GOOGLE_PASSWORD', 'REGISTRATION_CLOSED', 'ACCOUNT_SUSPENDED', 'RATE_LIMITED'] as const;
export function LoginForm({ next, deleted = false, google = false, problem }: { next: string; deleted?: boolean; google?: boolean; /** What went wrong on the way back from Google. */ problem?: string }) {
  const t = useTranslations('auth');
  const errors = useTranslations('errors');
  const [ticket, setTicket] = useState<string | null>(null);
  // Back from Google, and this account also asks for a code.
  useEffect(() => { const m = /^#code=([\w.-]{20,200})$/.exec(location.hash)?.[1]; if (m) { history.replaceState(null, '', location.pathname + location.search); setTicket(m); } }, []);
  const form = useApiForm<LoginInput>({
    schema: loginSchema, defaultValues: { email: '', password: '' },
    submit: async (body) => { const r = await api<{ ticket: string } | undefined>('/auth/login', { method: 'POST', body }); if (r) setTicket(r.ticket); else await enter(next); },
  });
  if (ticket) return <LoginCode ticket={ticket} next={next} back={() => { setTicket(null); form.reset(); form.mutation.reset(); }} />;
  return (
    <>
      <Title>{t('login.title')}</Title>
      {deleted && <p role="status" className="mb-5 rounded-2xl bg-panel p-4 text-sm">{t('login.deleted')}</p>}
      {problem && <p role="alert" className="mb-5 rounded-2xl bg-bad/10 p-4 text-sm">{errors(PROBLEMS.find((p) => p === problem) ?? 'GOOGLE_LOGIN')}</p>}
      {google && <GoogleButton next={next} />}
      <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
        {form.mutation.error && <ErrorNote error={form.mutation.error} />}
        <Field label={t('email')} type="email" autoComplete="email" {...form.field('email')} />
        <PasswordField label={t('password')} autoComplete="current-password" {...form.field('password')} />
        <Button type="submit" className="w-full" busy={form.mutation.isPending || form.mutation.isSuccess}>{t('login.submit')}</Button>
      </form>
      <p className="mt-5 text-sm"><TextLink href="/forgot-password">{t('login.forgot')}</TextLink></p>
      <p className="mt-3 text-sm text-muted">{t('login.other')} <TextLink href={withNext('/register', next)}>{t('register.submit')}</TextLink></p>
    </>
  );
}

/** Shown when the administrators have closed the door. */
export function Closed({ next }: { next: string }) {
  const t = useTranslations('auth');
  return <><Title>{t('closed.title')}</Title><p className="mb-6 text-muted">{t('closed.body')}</p><Button asChild className="w-full"><Link href={withNext('/login', next)}>{t('login.submit')}</Link></Button></>;
}

export function RegisterForm({ next, email = '', google = false }: { next: string; email?: string; google?: boolean }) {
  const t = useTranslations('auth');
  const locale = useLocale();
  const form = useApiForm<RegisterInput>({
    schema: registerSchema, defaultValues: { name: '', email, password: '', locale },
    submit: (body) => api('/auth/register', { method: 'POST', body: { ...body, locale } }).then(() => enter(next)),
  });
  return (
    <>
      <Title>{t('register.title')}</Title>
      {google && <GoogleButton next={next} />}
      <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
        {form.mutation.error && <ErrorNote error={form.mutation.error} />}
        <Field label={t('name')} autoComplete="name" {...form.field('name')} />
        <Field label={t('email')} type="email" autoComplete="email" {...form.field('email')} />
        <PasswordField label={t('password')} autoComplete="new-password" hint={t('passwordHint')} {...form.field('password')} />
        <Button type="submit" className="w-full" busy={form.mutation.isPending || form.mutation.isSuccess}>{t('register.submit')}</Button>
        {!google && <p className="text-sm text-muted"><Agree text="register.agree" /></p>}
      </form>
      <p className="mt-5 text-sm text-muted">{t('register.other')} <TextLink href={withNext('/login', next)}>{t('login.submit')}</TextLink></p>
    </>
  );
}

export function ForgotForm() {
  const t = useTranslations('auth');
  const form = useApiForm<ForgotPasswordInput>({
    schema: forgotPasswordSchema, defaultValues: { email: '' },
    submit: (body) => api('/auth/forgot-password', { method: 'POST', body }),
  });
  return (
    <>
      <Title>{t('forgot.title')}</Title>
      {form.mutation.isSuccess ? <p role="status">{t('forgot.done')}</p> : (
        <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
          <p className="text-muted">{t('forgot.body')}</p>
          {form.mutation.error && <ErrorNote error={form.mutation.error} />}
          <Field label={t('email')} type="email" autoComplete="email" {...form.field('email')} />
          <Button type="submit" className="w-full" busy={form.mutation.isPending}>{t('forgot.submit')}</Button>
        </form>
      )}
      <p className="mt-5 text-sm"><TextLink href="/login">{t('login.submit')}</TextLink></p>
    </>
  );
}

export function ResetForm({ token }: { token: string }) {
  const t = useTranslations('auth');
  const form = useApiForm<{ password: string }>({
    schema: resetPasswordSchema.pick({ password: true }), defaultValues: { password: '' },
    submit: ({ password }) => api('/auth/reset-password', { method: 'POST', body: { token, password } }),
  });
  return (
    <>
      <Title>{t('reset.title')}</Title>
      {form.mutation.isSuccess ? (
        <><p role="status" className="mb-5">{t('reset.done')}</p><Button asChild className="w-full"><Link href="/login">{t('login.submit')}</Link></Button></>
      ) : (
        <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
          {form.mutation.error && <ErrorNote error={form.mutation.error} />}
          <PasswordField label={t('newPassword')} autoComplete="new-password" hint={t('passwordHint')} {...form.field('password')} />
          <Button type="submit" className="w-full" busy={form.mutation.isPending}>{t('reset.submit')}</Button>
        </form>
      )}
    </>
  );
}

/** Nothing else opens before the six digits from the email are entered. */
export function VerifyEmail({ email, next, staff }: { email: string; next: string; staff: boolean }) {
  const t = useTranslations();
  const [wait, setWait] = useState(0);
  const asked = useRef(false);
  const send = useMutation({ mutationFn: (again: boolean) => api<CodeSent>('/auth/send-code', { method: 'POST', body: { again } }), onSuccess: (r) => setWait(r.wait) });
  const form = useApiForm<{ code: string }>({ schema: emailCodeSchema as never, defaultValues: { code: '' }, submit: (body) => api('/auth/verify-email', { method: 'POST', body }).then(() => location.assign(next)) });
  const logout = useMutation({ mutationFn: () => api('/auth/logout', { method: 'POST' }), onSuccess: () => location.assign('/login') });
  const { mutate } = send;
  useEffect(() => { if (!asked.current) { asked.current = true; mutate(false); } }, [mutate]);
  useEffect(() => { if (wait <= 0) return; const id = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(id); }, [wait]);
  return (
    <>
      <Title>{t('auth.verify.title')}</Title>
      <p className="mb-5 text-muted [overflow-wrap:anywhere]">{t.rich('auth.verify.body', { email, b: (c) => <strong className="font-semibold text-ink">{c}</strong> })}</p>
      <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
        {form.mutation.error && <ErrorNote error={form.mutation.error} />}
        {send.error && <ErrorNote error={send.error} />}
        <Field label={t('auth.verify.label')} hint={t('auth.verify.hint')} autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={12} className="[&_input]:text-2xl [&_input]:font-bold [&_input]:tracking-[0.4em]" {...form.field('code')} />
        <Button type="submit" className="w-full" busy={form.mutation.isPending || form.mutation.isSuccess}>{t('auth.verify.submit')}</Button>
        <Button variant="secondary" className="w-full" disabled={wait > 0} busy={send.isPending} onClick={() => { form.mutation.reset(); send.mutate(true); }}>{wait > 0 ? t('auth.verify.wait', { seconds: wait }) : t('auth.verify.again')}</Button>
      </form>
      <p className="mt-6 text-sm text-muted">{t('auth.verify.wrong')} <button type="button" disabled={logout.isPending} onClick={() => logout.mutate()} className="font-medium text-accent underline-offset-4 hover:underline">{t('header.logout')}</button></p>
      {staff && <p className="mt-3 text-sm text-muted">{t('auth.verify.staff')} <TextLink href="/admin/email">{t('adminEmail.title')}</TextLink></p>}
    </>
  );
}

export function Invite({ token, signedInAs }: { token: string; signedInAs: string | null }) {
  const t = useTranslations();
  const preview = useQuery({
    queryKey: ['invitation', token], retry: false, staleTime: Infinity,
    queryFn: () => api<InvitationPreview>('/organizations/invitations/preview', { method: 'POST', body: { token } }),
  });
  const accept = useMutation({
    mutationFn: () => api<{ organizationId: string }>('/organizations/invitations/accept', { method: 'POST', body: { token } }),
    onSuccess: ({ organizationId }) => { setCookie('org', organizationId); location.assign('/'); },
  });
  const logout = useMutation({ mutationFn: () => api('/auth/logout', { method: 'POST' }), onSuccess: () => location.reload() });
  const here = `/invite?token=${token}`;

  if (preview.isPending) return <div className="space-y-3"><Skeleton className="h-8" /><Skeleton className="h-20" /></div>;
  if (preview.error) return <><Title>{t('auth.invite.heading')}</Title><ErrorNote error={preview.error} /></>;
  const { organizationName, email, role, roleName } = preview.data;
  return (
    <>
      <Title>{t('auth.invite.title', { organization: organizationName })}</Title>
      <p className="mb-5 text-muted [overflow-wrap:anywhere]">{t('auth.invite.body', { role: roleName ?? t(`roles.${role as 'MEMBER'}`), email })}</p>
      {accept.error && <div className="mb-4"><ErrorNote error={accept.error} /></div>}
      {!signedInAs ? (
        <div className="grid gap-2">
          <Button asChild><Link href={`${withNext('/register', here)}&email=${encodeURIComponent(email)}`}>{t('auth.register.submit')}</Link></Button>
          <Button asChild variant="secondary"><Link href={withNext('/login', here)}>{t('auth.login.submit')}</Link></Button>
        </div>
      ) : signedInAs === email ? (
        <Button className="w-full" busy={accept.isPending || accept.isSuccess} onClick={() => accept.mutate()}>{t('auth.invite.accept')}</Button>
      ) : (
        <div className="space-y-4">
          <p className="text-sm [overflow-wrap:anywhere]">{t('auth.invite.wrongAccount', { email: signedInAs })}</p>
          <Button variant="secondary" className="w-full" busy={logout.isPending} onClick={() => logout.mutate()}>{t('header.logout')}</Button>
        </div>
      )}
    </>
  );
}
