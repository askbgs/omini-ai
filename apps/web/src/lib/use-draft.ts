'use client';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { z } from 'zod';
import { ApiError } from './api';

/** A form whose fields are typed as text but sent as something else, such as money. Wrong fields are marked before and after sending. */
export function useDraft<D extends object, S extends z.ZodType, R = void>(o: { start: D; convert: (d: D) => object; schema: S; submit: (body: z.output<S>) => Promise<R>; onSuccess?: (r: R) => void | Promise<unknown> }) {
  const [draft, setDraft] = useState(o.start);
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const mark = (list: { field: string; message: string }[]) => setWrong(Object.fromEntries(list.map((d) => [d.field, d.message])));
  const mutation = useMutation({ mutationFn: o.submit, onSuccess: o.onSuccess, onError: (e) => { if (e instanceof ApiError && Array.isArray(e.details)) mark(e.details as { field: string; message: string }[]); } });
  const set = (change: Partial<D>) => { setDraft((d) => ({ ...d, ...change })); setWrong((w) => Object.fromEntries(Object.entries(w).filter(([k]) => !(k in change)))); };
  return {
    draft, set, mutation, wrong,
    field: (name: keyof D & string) => ({ value: draft[name] as string, error: wrong[name], onChange: (e: { target: { value: string } }) => set({ [name]: e.target.value } as Partial<D>) }),
    submit: (e?: { preventDefault: () => void }) => {
      e?.preventDefault();
      const r = o.schema.safeParse(o.convert(draft));
      if (r.success) { setWrong({}); mutation.mutate(r.data); } else mark(r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    },
  };
}
/** Empty is "none". Anything that is not a number becomes NaN, which the schema refuses. */
export const toNumber = (s: string) => (s.trim() ? Number(s.replaceAll(',', '')) : null);
export const toCents = (s: string) => { const v = s.replaceAll(',', '').trim(); return v ? (/^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : NaN) : null; };
export const fromCents = (c: number | null) => (c === null ? '' : c % 100 ? (c / 100).toFixed(2) : String(c / 100));
