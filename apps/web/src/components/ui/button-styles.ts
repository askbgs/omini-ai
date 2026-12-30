import { cva } from 'class-variance-authority';

/** Kept apart from the button itself, so that pages made on the server can dress a link with it. */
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
