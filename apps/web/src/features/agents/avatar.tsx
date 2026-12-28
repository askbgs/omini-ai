import type { AgentAvatar } from '@omniai/shared';
import { BookOpen, Bot, ChartLine, Compass, GraduationCap, Headset, Heart, Languages, PenLine, Search, Store, Wrench, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export const AVATARS: Record<AgentAvatar, LucideIcon> = {
  bot: Bot, headset: Headset, book: BookOpen, search: Search, chart: ChartLine, pen: PenLine, store: Store, graduation: GraduationCap, heart: Heart, compass: Compass, wrench: Wrench, languages: Languages,
};

export function Avatar({ name, className }: { name: AgentAvatar; className?: string }) {
  const Icon = AVATARS[name] ?? Bot;
  return <span aria-hidden className={cn('grid size-11 shrink-0 place-items-center rounded-2xl bg-fill text-on-fill', className)}><Icon className="size-[55%]" strokeWidth={1.9} /></span>;
}
