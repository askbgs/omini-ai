import {
  BookOpen, Bot, CalendarCheck, Clapperboard, CreditCard, FolderHeart, Image, LayoutDashboard, MessageCircle, MessagesSquare, Plug, Settings, Workflow, type LucideIcon,
} from 'lucide-react';

export type NavKey = 'assistant' | 'workflows' | 'integrations' | 'whatsapp' | 'images' | 'videos' | 'creations' | 'overview' | 'chat' | 'agents' | 'knowledge' | 'billing' | 'settings';
export interface NavItem { key: NavKey; href: string; icon: LucideIcon }

export const NAV: { group: 'create' | 'automate' | 'library' | null; items: NavItem[] }[] = [
  { group: null, items: [{ key: 'overview', href: '/', icon: LayoutDashboard }] },
  { group: 'create', items: [{ key: 'chat', href: '/chat', icon: MessagesSquare }, { key: 'agents', href: '/agents', icon: Bot }, { key: 'images', href: '/images', icon: Image }, { key: 'videos', href: '/videos', icon: Clapperboard }] },
  { group: 'automate', items: [{ key: 'whatsapp', href: '/whatsapp', icon: MessageCircle }, { key: 'workflows', href: '/workflows', icon: Workflow }, { key: 'assistant', href: '/assistant', icon: CalendarCheck }] },
  { group: 'library', items: [{ key: 'knowledge', href: '/knowledge', icon: BookOpen }, { key: 'creations', href: '/library', icon: FolderHeart }, { key: 'integrations', href: '/integrations', icon: Plug }] },
  { group: null, items: [{ key: 'billing', href: '/billing', icon: CreditCard }, { key: 'settings', href: '/settings', icon: Settings }] },
];
