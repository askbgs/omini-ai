'use client';
import { cva, type VariantProps } from 'class-variance-authority';
import { CircleAlert, LoaderCircle, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { AlertDialog as AlertPrimitive, Dialog as DialogPrimitive, Slot } from 'radix-ui';
import { useId, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

export const buttonStyles = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors disabled:cursor-default aria-busy:opacity-70 [&_svg]:size-4',
  {
    variants: {
      variant: {
        primary: 'bg-fill text-on-fill hover:bg-fill-hover disabled:bg-raised disabled:text-muted',
        secondary: 'bg-raised hover:bg-line',
        ghost: 'text-muted hover:bg-raised hover:text-ink',
        danger: 'border border-bad/40 text-bad hover:bg-bad/10',
      },
      size: { md: 'min-h-11 px-5 py-2', sm: 'min-h-8 px-3 py-1', icon: 'size-10' },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

type ButtonProps = ComponentProps<'button'> & VariantProps<typeof buttonStyles> & { asChild?: boolean; busy?: boolean };

const never = () => () => {};
/** False in the server's HTML, true once the page can handle a submit itself. */
const useReady = () => useSyncExternalStore(never, () => true, () => false);

/** A submit button stays off until then: a browser submitting on its own would put the fields in the address bar. */
export function Button({ className, variant, size, asChild, busy, disabled, children, type = 'button', ...props }: ButtonProps) {
  const ready = useReady();
  if (asChild) return <Slot.Root className={cn(buttonStyles({ variant, size }), className)} {...props}>{children}</Slot.Root>;
  return (
    <button type={type} className={cn(buttonStyles({ variant, size }), className)} disabled={disabled || busy || (type === 'submit' && !ready)} aria-busy={busy || undefined} {...props}>
      {busy && <LoaderCircle className="animate-spin" />}
      {children}
    </button>
  );
}

export const controlStyles =
  'w-full min-h-11 rounded-xl border bg-bg px-3.5 py-2 text-base outline-offset-0 placeholder:text-muted/70 aria-invalid:border-bad sm:text-sm';

type FieldProps = ComponentProps<'input'> & { label: string; error?: string; hint?: ReactNode; trailing?: ReactNode };

export function Field({ label, error, hint, trailing, className, ...props }: FieldProps) {
  const t = useTranslations('validation');
  const id = useId();
  const message = error && (t.has(error as 'invalid') ? t(error as 'invalid') : t('invalid'));
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <div className="relative">
        <input id={id} className={cn(controlStyles, trailing && 'pr-12')} aria-invalid={!!error} aria-describedby={message || hint ? `${id}-note` : undefined} {...props} />
        {trailing && <div className="absolute inset-y-0 right-1 flex items-center">{trailing}</div>}
      </div>
      {(message || hint) && <p id={`${id}-note`} className={cn('text-sm', message ? 'text-bad' : 'text-muted')}>{message || hint}</p>}
    </div>
  );
}

type AreaProps = Omit<ComponentProps<'textarea'>, 'ref'> & { label: string; error?: string; hint?: string; ref?: React.Ref<HTMLTextAreaElement> };
export function TextArea({ label, error, hint, className, ...props }: AreaProps) {
  const t = useTranslations('validation');
  const id = useId();
  const message = error && (t.has(error as 'invalid') ? t(error as 'invalid') : t('invalid'));
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <textarea id={id} className={cn(controlStyles, 'leading-relaxed [field-sizing:content]', className)} aria-invalid={!!error} aria-describedby={message || hint ? `${id}-note` : undefined} {...props} />
      {(message || hint) && <p id={`${id}-note`} className={cn('text-sm', message ? 'text-bad' : 'text-muted')}>{message || hint}</p>}
    </div>
  );
}

export function SelectField({ label, hint, className, children, ...props }: ComponentProps<'select'> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <select id={id} className={cn(controlStyles, className)} aria-describedby={hint ? `${id}-note` : undefined} {...props}>{children}</select>
      {hint && <p id={`${id}-note`} className="text-sm text-muted">{hint}</p>}
    </div>
  );
}

/** A tick box with a title and an explanation, as one large target. */
export function CheckRow({ title, body, className, ...props }: ComponentProps<'input'> & { title: string; body?: ReactNode }) {
  return (
    <label className={cn('flex cursor-pointer items-start gap-3 rounded-2xl p-3 text-sm hover:bg-raised has-disabled:cursor-default has-disabled:opacity-60', className)}>
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-fill" {...props} />
      <span className="min-w-0"><span className="block font-medium [overflow-wrap:anywhere]">{title}</span>{body && <span className="block text-muted">{body}</span>}</span>
    </label>
  );
}

export function Card({ title, action, className, children, ...props }: ComponentProps<'section'> & { title?: string; action?: ReactNode }) {
  return (
    <section className={cn('rounded-3xl bg-panel p-5 sm:p-7', className)} {...props}>
      {title && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold tracking-tight">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return <div className="max-w-xl py-6"><h2 className="text-2xl font-bold tracking-tight">{title}</h2><p className="mt-2 text-muted">{body}</p>{action && <div className="mt-6">{action}</div>}</div>;
}

export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('animate-pulse rounded-lg bg-raised', className)} />;

export const PageTitle = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
    <h1 className="text-3xl font-extrabold tracking-tight [overflow-wrap:anywhere] sm:text-4xl">{children}</h1>
    {action}
  </div>
);

/** Translates any failure into a sentence the reader can act on. */
export function useErrorText() {
  const t = useTranslations('errors');
  return (error: unknown) => t(error instanceof ApiError ? error.code : 'INTERNAL');
}

const PLAN_ERRORS = ['PLAN_LIMIT', 'PLAN_VIDEO', 'PLAN_ROLES', 'INSUFFICIENT_CREDITS', 'MEMBER_LIMIT_REACHED'];
/** The words of a payment gateway, for administrators who set it up. */
const said = (e: unknown) => (e instanceof ApiError && e.code.startsWith('GATEWAY_') && Array.isArray(e.details) ? (e.details as { field: string; message: string }[]).find((d) => d.field === 'said')?.message : null);

export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const text = useErrorText();
  const t = useTranslations('common');
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-bad/40 bg-bad/10 px-3 py-2.5 text-sm">
      <CircleAlert className="size-4 shrink-0 text-bad" />
      <span className="min-w-0 flex-1">{text(error)}{said(error) && <span className="mt-0.5 block text-muted [overflow-wrap:anywhere]">{said(error)}</span>}</span>
      {error instanceof ApiError && PLAN_ERRORS.includes(error.code) && <Button asChild variant="secondary" size="sm"><Link href="/billing/plans">{t('seePlans')}</Link></Button>}
      {onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>{t('retry')}</Button>}
    </div>
  );
}

const overlay = 'fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]';
const sheet = 'fixed left-1/2 top-[12vh] z-50 max-h-[80vh] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 overflow-y-auto rounded-3xl border bg-panel p-6 shadow-2xl shadow-black/40 [animation:rise_.18s_ease-out]';

export function Dialog({ open, onOpenChange, title, wide, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; wide?: boolean; children: ReactNode }) {
  const t = useTranslations('common');
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={overlay} />
        <DialogPrimitive.Content className={cn(sheet, wide && 'top-[5vh] max-h-[90vh] max-w-4xl')} aria-describedby={undefined}>
          <div className="mb-4 flex items-start justify-between gap-4">
            <DialogPrimitive.Title className="min-w-0 text-lg font-semibold [overflow-wrap:anywhere]">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className={cn(buttonStyles({ variant: 'ghost', size: 'sm' }), '-mr-2 -mt-1 px-2')} aria-label={t('close')}><X /></DialogPrimitive.Close>
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function ConfirmDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; title: string; body: string; action: string; busy: boolean; onConfirm: () => void }) {
  const t = useTranslations('common');
  return (
    <AlertPrimitive.Root open={props.open} onOpenChange={props.onOpenChange}>
      <AlertPrimitive.Portal>
        <AlertPrimitive.Overlay className={overlay} />
        <AlertPrimitive.Content className={sheet}>
          <AlertPrimitive.Title className="text-lg font-semibold">{props.title}</AlertPrimitive.Title>
          <AlertPrimitive.Description className="mt-2 text-sm text-muted">{props.body}</AlertPrimitive.Description>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <AlertPrimitive.Cancel className={buttonStyles({ variant: 'secondary' })}>{t('cancel')}</AlertPrimitive.Cancel>
            <Button variant="danger" busy={props.busy} onClick={props.onConfirm}>{props.action}</Button>
          </div>
        </AlertPrimitive.Content>
      </AlertPrimitive.Portal>
    </AlertPrimitive.Root>
  );
}
