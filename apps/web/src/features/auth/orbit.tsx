'use client';
import { Pause, Play } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type CSSProperties } from 'react';
import agents from '@/assets/modules/agents.webp';
import assistant from '@/assets/modules/assistant.webp';
import chat from '@/assets/modules/chat.webp';
import images from '@/assets/modules/images.webp';
import knowledge from '@/assets/modules/knowledge.webp';
import videos from '@/assets/modules/videos.webp';
import whatsapp from '@/assets/modules/whatsapp.webp';
import workflows from '@/assets/modules/workflows.webp';
import { Mark } from '@/components/logo';
import { cn } from '@/lib/utils';

const MODULES = { chat, images, agents, videos, whatsapp, workflows, assistant, knowledge };

/** Everything OmniAI does, circling its mark. What passes in front says its name. Decoration only: the motion is all CSS. */
export function Orbit() {
  const t = useTranslations();
  const [paused, setPaused] = useState(false);
  const items = Object.entries(MODULES) as [keyof typeof MODULES, typeof chat][];
  return (
    <div className={cn('orbit relative min-h-0 flex-1', paused && 'orbit-paused')}>
      <div aria-hidden className="absolute inset-0">
        <div className="orbit-line" />
        <div className="orbit-mark"><Mark solid className="size-full" /></div>
        {items.map(([key, src], i) => {
          const at = i / items.length;
          return (
            <div key={key} className="orbit-item" style={{ '--at': at, offsetDistance: `${at * 100}%`, zIndex: at > 0 && at < 0.5 ? 3 : 1 } as CSSProperties}>
              {/* Scaled in here: on the item itself it would shrink the ring, too. */}
              <div className="orbit-size" style={{ scale: 0.85 + 0.3 * Math.sin(at * 2 * Math.PI) }}>
              {/* Small and already compressed, so the image service would only add a request. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src.src} alt="" width={256} height={256} className={key === 'workflows' ? 'orbit-turn' : 'orbit-bob'} />
              <span className="orbit-name" style={{ opacity: at === 0.25 ? 1 : 0 }}>{t(`nav.${key}`)}</span>
              </div>
            </div>
          );
        })}
      </div>
      <button type="button" aria-label={t(paused ? 'common.playMotion' : 'common.pauseMotion')} onClick={() => setPaused(!paused)} className="absolute right-0 top-0 z-10 flex size-10 items-center justify-center rounded-full bg-on-fill/10 outline-on-fill hover:bg-on-fill/20 motion-reduce:hidden">{paused ? <Play className="size-4" /> : <Pause className="size-4" />}</button>
    </div>
  );
}
