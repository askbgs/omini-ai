export const Mark = ({ className = 'size-8' }: { className?: string }) => (
  <svg viewBox="4 4 24 23" fill="none" strokeWidth="2.6" className={className} aria-hidden>
    <circle cx="16" cy="12" r="6" stroke="var(--blue)" />
    <circle cx="11.8" cy="19" r="6" stroke="var(--cyan)" />
    <circle cx="20.2" cy="19" r="6" stroke="var(--violet)" />
  </svg>
);

export const Logo = () => (
  <span className="flex items-center gap-2.5 text-lg font-bold tracking-tight"><Mark className="size-7" />OmniAI</span>
);
