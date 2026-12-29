import type { PlatformPermission } from '@omniai/shared';
import {
  BookOpen, Bot, CalendarCheck, Clapperboard, CreditCard, FolderHeart, Image, LayoutDashboard, MessageCircle, MessagesSquare, Plug, Settings, Workflow, type LucideIcon,
  Activity, Banknote, Bug, HeartPulse, Building2, ChartColumn, Gauge, Landmark, LifeBuoy, Mail, ScrollText, SlidersHorizontal, Sparkles, Users,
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

export interface AdminNavItem { key: 'home' | 'users' | 'workspaces' | 'support' | 'billing' | 'payments' | 'gateways' | 'usage' | 'ai' | 'email' | 'google' | 'microsoft' | 'jobs' | 'health' | 'errors' | 'audit' | 'system'; href: string; icon: LucideIcon; needs: PlatformPermission }
export const ADMIN_NAV: { group: 'people' | 'money' | 'run' | 'set' | null; items: AdminNavItem[] }[] = [
  { group: null, items: [{ key: 'home', href: '/admin', icon: Gauge, needs: 'view' }] },
  { group: 'people', items: [{ key: 'users', href: '/admin/users', icon: Users, needs: 'view' }, { key: 'workspaces', href: '/admin/workspaces', icon: Building2, needs: 'view' }, { key: 'support', href: '/admin/support', icon: LifeBuoy, needs: 'support' }] },
  { group: 'money', items: [{ key: 'billing', href: '/admin/billing', icon: CreditCard, needs: 'billing' }, { key: 'payments', href: '/admin/payments', icon: Banknote, needs: 'billing' }, { key: 'usage', href: '/admin/usage', icon: ChartColumn, needs: 'billing' }] },
  { group: 'run', items: [{ key: 'health', href: '/admin/health', icon: HeartPulse, needs: 'view' }, { key: 'errors', href: '/admin/errors', icon: Bug, needs: 'view' }, { key: 'jobs', href: '/admin/jobs', icon: Activity, needs: 'view' }, { key: 'audit', href: '/admin/audit', icon: ScrollText, needs: 'view' }] },
  { group: 'set', items: [{ key: 'system', href: '/admin/system', icon: SlidersHorizontal, needs: 'settings' }, { key: 'ai', href: '/admin/ai', icon: Sparkles, needs: 'settings' }, { key: 'gateways', href: '/admin/gateways', icon: Landmark, needs: 'billing' }, { key: 'email', href: '/admin/email', icon: Mail, needs: 'settings' }, { key: 'google', href: '/admin/google', icon: Plug, needs: 'settings' }, { key: 'microsoft', href: '/admin/microsoft', icon: Plug, needs: 'settings' }] },
];
