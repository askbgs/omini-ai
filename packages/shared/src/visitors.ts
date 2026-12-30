import { z } from 'zod';
import type { AgentAvatar } from './domain.js';

// --- Agents that customers talk to, by link or on a website ---

/** After this, conversations with visitors are deleted. */
export const VISITOR_DAYS = 180;
const website = z.string().trim().toLowerCase()
  // People paste the whole address.
  .transform((v) => v.replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, ''))
  .pipe(z.string().max(253).regex(/^(?!.*\.\.)[a-z0-9][a-z0-9.-]*\.[a-z][a-z0-9-]*$/, 'host'));
export const shareSettingsSchema = z.object({
  greeting: z.string().trim().max(300, 'tooLong').default(''),
  suggestions: z.array(z.string().trim().min(1).max(80, 'tooLong')).max(4).default([]),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#ffd60a'),
  /** Visitors spend the credits of the workspace, so there is always an end to it. */
  dailyCredits: z.coerce.number('number').int('number').min(10, 'min').max(100_000, 'max').default(300),
  /** Empty: every website may show it. */
  domains: z.array(website).max(20).default([]),
  /** Offers a form for name and phone number. */
  askContact: z.boolean().default(true),
});
export type ShareSettings = z.output<typeof shareSettingsSchema>;
export const agentShareSchema = z.object({ isOn: z.boolean(), settings: shareSettingsSchema });
export interface AgentShareState { share: { key: string; url: string; script: string; isOn: boolean; settings: ShareSettings } | null; chats30: number; credits30: number; creditsToday: number; waiting: number }

const token = z.string().regex(/^[\w-]{20,100}$/).nullish();
const source = z.string().max(253).regex(/^[a-z0-9.-]*$/i).default('');
export const visitorMessageSchema = z.object({ text: z.string().trim().min(1, 'required').max(1000, 'tooLong'), token, source });
export const visitorContactSchema = z.object({
  token, source, name: z.string().trim().min(1, 'required').max(80, 'tooLong'),
  contact: z.string().trim().max(200, 'tooLong').refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || (/^[+\d\s()./-]+$/.test(v) && v.replace(/\D/g, '').length >= 7), 'contact'),
  note: z.string().trim().max(500, 'tooLong').default(''),
});
export interface PublicAgent { name: string; description: string; avatar: AgentAvatar; business: string; greeting: string; suggestions: string[]; color: string; askContact: boolean; domains: string[] }
export interface VisitorLine { id: string; fromVisitor: boolean; text: string; at: string }
export interface VisitorReply { token: string; /** Null when it cannot answer right now. */ reply: VisitorLine | null; /** Somebody of the team should take over. */ needsPerson: boolean }
export interface VisitorChatItem { id: string; name: string | null; contact: string | null; note: string | null; needsPerson: boolean; preview: string; source: string; lastMessageAt: string; messages: number; credits: number }
export const visitorListSchema = z.object({ waiting: z.literal('true').optional(), before: z.iso.datetime().optional() });
