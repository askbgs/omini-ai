/** Three joined rings: one for each language. `solid` draws all of them in the text colour, for use on yellow. */
export const Mark = ({ className = 'size-8', solid = false }: { className?: string; solid?: boolean }) => (
  <svg viewBox="4 4 24 23" fill="none" strokeWidth="3" stroke="currentColor" className={className} aria-hidden>
    <circle cx="11.8" cy="19" r="6" />
    <circle cx="20.2" cy="19" r="6" />
    <circle cx="16" cy="12" r="6" stroke={solid ? undefined : 'var(--fill)'} />
  </svg>
);

export const Logo = ({ solid }: { solid?: boolean }) => (
  <span className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight"><Mark className="size-7" solid={solid} />OmniAI</span>
);
