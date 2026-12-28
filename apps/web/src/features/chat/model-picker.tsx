'use client';
import type { ChatModel } from '@omniai/shared';
import { Check, ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, controlStyles, Dialog } from '@/components/ui';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

/** A price people can picture: about a page of conversation in, half a page out. */
const typicalReply = (m: ChatModel) => (1500 * m.inputCredits + 500 * m.outputCredits) / 1e6;

export function ModelPicker({ models, value, onChange }: { models: ChatModel[]; value: ChatModel | undefined; onChange: (m: ChatModel) => void }) {
  const t = useTranslations('chat');
  const format = useFormat();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = models.filter((m) => `${m.maker} ${m.name}`.toLowerCase().includes(q));
  const pick = (m: ChatModel) => { onChange(m); setOpen(false); };
  return (
    <>
      <Button variant="ghost" size="sm" className="min-w-0 shrink px-2.5" aria-label={`${t('model')}: ${value?.name ?? t('chooseModel')}`} onClick={() => { setQuery(''); setOpen(true); }}>
        <span className="truncate">{value?.name ?? t('chooseModel')}</span><ChevronDown className="size-3.5!" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={t('chooseModel')}>
        <form onSubmit={(e) => { e.preventDefault(); if (shown[0]) pick(shown[0]); }}>
          <input autoFocus className={controlStyles} aria-label={t('searchModels')} placeholder={t('searchModels')} value={query} onChange={(e) => setQuery(e.target.value)} />
        </form>
        <ul className="-mx-2 mt-3 space-y-0.5">
          {shown.map((m) => {
            const cost = typicalReply(m);
            return (
              <li key={m.id}>
                <button type="button" onClick={() => pick(m)} aria-pressed={m.id === value?.id} className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-raised">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{m.name} <span className="font-normal text-muted">{m.maker}</span></span>
                    <span className="block text-muted">
                      {cost ? t('perReply', { credits: format.number(Number(cost.toPrecision(2))) }) : t('freeModel')}{m.vision && ` · ${t('seesImages')}`}
                    </span>
                  </span>
                  <Check className={cn('mt-0.5 size-4 shrink-0 text-accent', m.id !== value?.id && 'invisible')} />
                </button>
              </li>
            );
          })}
        </ul>
      </Dialog>
    </>
  );
}
