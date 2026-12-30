'use client';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Image, { type StaticImageData } from 'next/image';
import { useState } from 'react';
import { cn } from '@/lib/utils';

export const JOBS = ['whatsapp', 'chat', 'images', 'workflows', 'assistant'] as const;
export type Screens = Record<(typeof JOBS)[number], { wide: StaticImageData; tall: StaticImageData }>;

/** Choose a job, see the real screen that does it. On phones the picture opens under the job, on big screens beside the list. */
export function Jobs({ screens }: { screens: Screens }) {
  const t = useTranslations('site.jobs');
  const [open, setOpen] = useState<(typeof JOBS)[number]>('whatsapp');
  return (
    <div className="grid gap-x-10 lg:grid-cols-[minmax(17rem,22rem)_1fr] xl:gap-x-14">
      <div>
        <h2 className="text-xl font-bold">{t('title')}</h2>
        <ul className="mt-3 border-b border-on-fill/25">
          {JOBS.map((j) => (
            <li key={j} className="border-t border-on-fill/25">
              <h3><button type="button" id={`job-${j}`} aria-expanded={open === j} aria-controls={`what-${j}`} onClick={() => setOpen(j)} className="flex min-h-14 w-full items-center justify-between gap-3 py-3 text-left text-lg font-bold leading-snug">
                {t(`${j}.name`)}<ChevronDown aria-hidden className={cn('size-5 shrink-0 transition-transform lg:-rotate-90', open === j && 'rotate-180 lg:hidden')} />
              </button></h3>
              <div id={`what-${j}`} role="region" aria-labelledby={`job-${j}`} hidden={open !== j} className="pb-5">
                <p className="max-w-prose">{t(`${j}.body`)}</p>
                <Image src={screens[j].tall} alt={t(`${j}.alt`)} unoptimized loading="lazy" className="mx-auto mt-5 w-full max-w-sm rounded-2xl lg:hidden" />
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm">{t('note')}</p>
      </div>
      {/* Reaches out of the yellow into the page below. */}
      <div className="relative -mb-32 hidden lg:block">
        {JOBS.map((j) => <Image key={j} src={screens[j].wide} alt={t(`${j}.alt`)} hidden={open !== j} unoptimized loading={j === 'whatsapp' ? 'eager' : 'lazy'} className="w-full rounded-2xl" />)}
      </div>
    </div>
  );
}
