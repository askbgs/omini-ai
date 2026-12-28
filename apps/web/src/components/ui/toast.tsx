'use client';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

type Toast = { id: number; text: string; bad: boolean };
const Context = createContext<(text: string, bad?: boolean) => void>(() => undefined);
export const useToast = () => useContext(Context);

let nextId = 0;
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const show = useCallback((text: string, bad = false) => {
    const id = ++nextId;
    setToasts((t) => [...t.slice(-2), { id, text, bad }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }, []);
  return (
    <Context value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-[60] flex flex-col items-center gap-2 sm:items-end">
        {toasts.map((t) => (
          <p key={t.id} className="pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-xl border bg-raised px-4 py-3 text-sm shadow-xl shadow-black/20 [animation:rise_.2s_ease-out]">
            {t.bad ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-bad" /> : <CircleCheck className="mt-0.5 size-4 shrink-0 text-good" />}
            {t.text}
          </p>
        ))}
      </div>
    </Context>
  );
}
