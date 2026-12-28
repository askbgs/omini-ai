import {
  BookOpen, Bot, CalendarCheck, Clapperboard, CreditCard, FolderHeart, Image, LayoutDashboard, MessageCircle, MessagesSquare, Plug, Settings, Workflow, type LucideIcon,
} from 'lucide-react';

/** `phase` marks modules that are not built yet. Remove it, and point href at the real page, when one ships. */
export const MODULES = {
  assistant: { icon: CalendarCheck, phase: 7 },
} satisfies Record<string, { icon: LucideIcon; phase: number }>;
export type ModuleKey = keyof typeof MODULES;

export type NavKey = ModuleKey | 'workflows' | 'integrations' | 'whatsapp' | 'images' | 'videos' | 'creations' | 'overview' | 'chat' | 'agents' | 'knowledge' | 'billing' | 'settings';
export interface NavItem { key: NavKey; href: string; icon: LucideIcon; phase?: number }

const module = (key: ModuleKey): NavItem => ({ key, href: `/m/${key}`, ...MODULES[key] });

export const NAV: { group: 'create' | 'automate' | 'library' | null; items: NavItem[] }[] = [
  { group: null, items: [{ key: 'overview', href: '/', icon: LayoutDashboard }] },
  { group: 'create', items: [{ key: 'chat', href: '/chat', icon: MessagesSquare }, { key: 'agents', href: '/agents', icon: Bot }, { key: 'images', href: '/images', icon: Image }, { key: 'videos', href: '/videos', icon: Clapperboard }] },
  { group: 'automate', items: [{ key: 'whatsapp', href: '/whatsapp', icon: MessageCircle }, { key: 'workflows', href: '/workflows', icon: Workflow }, module('assistant')] },
  { group: 'library', items: [{ key: 'knowledge', href: '/knowledge', icon: BookOpen }, { key: 'creations', href: '/library', icon: FolderHeart }, { key: 'integrations', href: '/integrations', icon: Plug }] },
  { group: null, items: [{ key: 'billing', href: '/billing', icon: CreditCard }, { key: 'settings', href: '/settings', icon: Settings }] },
];
