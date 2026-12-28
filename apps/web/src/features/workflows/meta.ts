import { NODE_CONFIG, STEP_GROUPS, TRIGGERS, handlesOf, isTrigger, type NodeType, type WorkflowDefinition, type WorkflowField, type WorkflowNode } from '@omniai/shared';
import {
  Bot, CalendarClock, ClipboardList, Database, FileText, Funnel, GitBranch, GitMerge, Globe, HandHelping, HardDrive, Hourglass, Languages, Mail, Megaphone, MessageCircle, MousePointerClick, PenLine, Repeat, ScanText, Send, Sheet, Shuffle, Tags, UserRoundPlus, Webhook, Workflow, type LucideIcon,
} from 'lucide-react';

export const ICONS: Record<NodeType, LucideIcon> = {
  manual: MousePointerClick, schedule: CalendarClock, form: ClipboardList, webhook: Webhook, whatsapp_in: MessageCircle, ai_text: PenLine, ai_summarize: FileText, ai_classify: Tags, ai_extract: ScanText, ai_translate: Languages, ai_agent: Bot,
  condition: GitBranch, switch: Shuffle, filter: Funnel, merge: GitMerge, loop: Repeat, delay: Hourglass, approval: HandHelping, whatsapp_send: MessageCircle, email: Mail, telegram: Send, notify: Megaphone,
  google_sheets: Sheet, google_drive: HardDrive, contact: UserRoundPlus, document: FileText, postgres: Database, http: Globe, n8n: Workflow,
};
export const GROUPS = { trigger: TRIGGERS, ...STEP_GROUPS } as const;
export type GroupKey = keyof typeof GROUPS;

export type FieldKind = 'line' | 'area' | 'code' | 'number' | 'check' | 'select' | 'time' | 'weekdays' | 'timezone' | 'pairs' | 'rules' | 'categories' | 'cases' | 'extract' | 'fields' | 'params' | 'waParams' | 'connection' | 'agent' | 'model' | 'waNumber' | 'waTemplate' | 'chat' | 'n8nWorkflow' | 'address';
export interface FieldSpec {
  k: string; kind: FieldKind; /** Blanks can be put in here. */ data?: boolean; options?: readonly string[]; /** Where the names of the options are kept. */ names?: string; hint?: boolean; optional?: boolean; min?: number; max?: number;
  when?: (c: Record<string, unknown>) => boolean;
}
const every = (...x: string[]) => (c: Record<string, unknown>) => x.includes((c.every as string | undefined) ?? 'day');
const length: FieldSpec = { k: 'length', kind: 'select', options: ['short', 'medium', 'long'], names: 'lengths' };
const rules: FieldSpec[] = [{ k: 'match', kind: 'select', options: ['all', 'any'], names: 'matches', when: (c) => ((c.rules as unknown[] | undefined)?.length ?? 0) > 1 }, { k: 'rules', kind: 'rules' }];
const connection: FieldSpec = { k: 'connectionId', kind: 'connection' };
const area = (k: string, o: Partial<FieldSpec> = {}): FieldSpec => ({ k, kind: 'area', data: true, ...o });
const line = (k: string, o: Partial<FieldSpec> = {}): FieldSpec => ({ k, kind: 'line', data: true, ...o });

/** What the panel shows for each kind of step, in this order. */
export const FIELDS: Record<NodeType, FieldSpec[]> = {
  manual: [{ k: 'fields', kind: 'fields', hint: true }],
  schedule: [
    { k: 'every', kind: 'select', options: ['minutes', 'day', 'week', 'month'], names: 'every' }, { k: 'minutes', kind: 'number', min: 5, max: 1440, when: every('minutes') }, { k: 'weekdays', kind: 'weekdays', when: every('week') }, { k: 'day', kind: 'number', min: 1, max: 31, hint: true, when: every('month') },
    { k: 'time', kind: 'time', when: every('day', 'week', 'month') }, { k: 'timezone', kind: 'timezone', when: every('day', 'week', 'month') },
  ],
  form: [{ k: 'address', kind: 'address' }, line('title', { data: false }), area('intro', { data: false, optional: true }), { k: 'fields', kind: 'fields' }, line('button', { data: false, optional: true }), area('thanks', { data: false, optional: true })],
  webhook: [{ k: 'address', kind: 'address' }],
  whatsapp_in: [{ k: 'numberId', kind: 'waNumber', optional: true }, line('words', { data: false, optional: true, hint: true }), { k: 'quiet', kind: 'check', hint: true }],
  ai_text: [area('prompt'), area('instructions', { optional: true, hint: true }), length, { k: 'modelId', kind: 'model', optional: true }],
  ai_summarize: [area('text'), length, { k: 'language', kind: 'select', options: ['same', 'en', 'ta', 'si'], names: 'languages' }],
  ai_classify: [area('text'), { k: 'categories', kind: 'categories', hint: true }],
  ai_extract: [area('text'), { k: 'fields', kind: 'extract' }],
  ai_translate: [area('text'), { k: 'language', kind: 'select', options: ['en', 'ta', 'si', 'hi', 'ml', 'ar', 'zh', 'ja', 'ko', 'fr', 'de', 'es', 'it', 'ru'], names: 'intl' }],
  ai_agent: [{ k: 'agentId', kind: 'agent', hint: true }, area('task')],
  condition: rules, switch: [line('value'), { k: 'cases', kind: 'cases' }], filter: [line('items', { hint: true }), ...rules], merge: [], loop: [line('items', { hint: true }), { k: 'max', kind: 'number', min: 1, max: 200 }],
  delay: [{ k: 'amount', kind: 'number', min: 1, max: 1000 }, { k: 'unit', kind: 'select', options: ['minutes', 'hours', 'days'], names: 'units' }], approval: [area('message'), { k: 'hours', kind: 'number', min: 1, max: 720, hint: true }],
  whatsapp_send: [{ k: 'numberId', kind: 'waNumber' }, line('to', { hint: true }), { k: 'mode', kind: 'select', options: ['text', 'template'], names: 'modes', hint: true }, area('text', { when: (c) => c.mode !== 'template' }), { k: 'templateId', kind: 'waTemplate', when: (c) => c.mode === 'template' }, { k: 'params', kind: 'waParams', data: true, when: (c) => c.mode === 'template' }],
  email: [connection, line('to'), line('subject'), area('body')], telegram: [connection, { k: 'chatId', kind: 'chat', data: true }, area('text')], notify: [area('text'), { k: 'to', kind: 'select', options: ['managers', 'everyone'], names: 'who' }],
  google_sheets: [
    connection, { k: 'action', kind: 'select', options: ['append', 'find', 'update'], names: 'sheetActions' }, line('spreadsheet', { data: false, hint: true }), line('sheet', { data: false, optional: true }),
    line('matchColumn', { data: false, when: (c) => c.action === 'find' || c.action === 'update' }), line('matchValue', { when: (c) => c.action === 'find' || c.action === 'update' }), { k: 'values', kind: 'pairs', data: true, hint: true, when: (c) => c.action !== 'find' },
  ],
  google_drive: [connection, line('name'), area('content'), { k: 'format', kind: 'select', options: ['document', 'text'], names: 'formats' }],
  contact: [line('phone'), line('name', { optional: true }), line('email', { optional: true }), line('tags', { optional: true, hint: true }), area('notes', { optional: true }), { k: 'optIn', kind: 'check', hint: true }, line('optInSource', { when: (c) => c.optIn === true })],
  document: [line('name'), area('content', { hint: true })],
  postgres: [connection, { k: 'query', kind: 'code', hint: true }, { k: 'params', kind: 'params', data: true }],
  http: [
    { ...connection, optional: true, hint: true }, { k: 'method', kind: 'select', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }, line('url'), { k: 'headers', kind: 'pairs', data: true, optional: true },
    { k: 'body', kind: 'select', options: ['none', 'fields', 'text'], names: 'bodies', when: (c) => !!c.method && c.method !== 'GET' }, { k: 'fields', kind: 'pairs', data: true, when: (c) => c.method !== 'GET' && c.body === 'fields' }, area('text', { when: (c) => c.method !== 'GET' && c.body === 'text' }),
  ],
  n8n: [connection, { k: 'path', kind: 'n8nWorkflow' }, { k: 'values', kind: 'pairs', data: true }],
};

/** What later steps can use. `null` stands for the whole result. */
export function outputsOf(n: WorkflowNode): string[] {
  const c = n.config, keys = (list: unknown) => (Array.isArray(list) ? (list as { key?: string }[]).map((f) => f.key ?? '').filter(Boolean) : []);
  switch (n.type) {
    case 'manual': case 'form': return keys(c.fields as WorkflowField[]);
    case 'schedule': return ['time'];
    case 'webhook': return ['body', 'query'];
    case 'whatsapp_in': return ['text', 'name', 'phone', 'contact_id', 'kind'];
    case 'ai_extract': return keys(c.fields);
    case 'ai_classify': return ['category'];
    case 'ai_text': case 'ai_summarize': case 'ai_translate': case 'ai_agent': case 'notify': return ['text'];
    case 'filter': return ['items', 'count'];
    case 'loop': return ['results', 'count'];
    case 'approval': return ['approved'];
    case 'google_sheets': return c.action === 'find' ? ['rows', 'rows[0]', 'count'] : c.action === 'update' ? ['row'] : ['range'];
    case 'google_drive': case 'document': return ['link', ...(n.type === 'document' ? ['name'] : [])];
    case 'contact': return ['id', 'name', 'phone', 'is_new'];
    case 'postgres': return ['rows', 'rows[0]', 'count'];
    case 'http': case 'n8n': return ['data', 'status'];
    case 'switch': return ['value'];
    case 'condition': return ['result'];
    default: return [];
  }
}

/** A short id that people can read inside a blank: ai_text, ai_text_2. */
export function newId(type: NodeType, taken: Iterable<string>): string {
  const used = new Set(taken), base = isTrigger(type) ? 'start' : type;
  for (let i = 1; ; i++) { const id = i === 1 ? base : `${base}_${i}`; if (!used.has(id)) return id; }
}
const STARTERS: Partial<Record<NodeType, Record<string, unknown>>> = {
  form: { fields: [{ key: 'name', label: '', type: 'text', required: true, options: [] }] }, condition: { rules: [{ left: '', op: 'equals', right: '' }] }, filter: { rules: [{ left: '{{item}}', op: 'not_empty', right: '' }] },
  ai_classify: { categories: [{ id: 'cat_1', name: '', description: '' }, { id: 'cat_2', name: '', description: '' }] }, switch: { cases: [{ id: 'case_1', value: '' }] }, ai_extract: { fields: [{ key: 'name', description: '', type: 'text' }] },
};
/** Every setting with a default starts with it, so the panel shows what will really happen. */
export function starterConfig(type: NodeType): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  for (const [k, schema] of Object.entries((NODE_CONFIG[type] as unknown as { shape: Record<string, { safeParse: (v: unknown) => { success: boolean; data?: unknown } }> }).shape)) { const r = schema.safeParse(undefined); if (r.success && r.data !== undefined) config[k] = r.data; }
  return { ...config, ...STARTERS[type] };
}

/** Keys and accounts belong to one workspace, so a file for others does not contain them. */
export function forExport(d: WorkflowDefinition): WorkflowDefinition {
  return { ...d, nodes: d.nodes.map((n) => ({ ...n, config: Object.fromEntries(Object.entries(n.config).filter(([k]) => !['connectionId', 'agentId', 'modelId', 'numberId', 'templateId', 'chatId', 'spreadsheet'].includes(k))) })) };
}
export const freeHandle = (d: Pick<WorkflowDefinition, 'edges'>, n: WorkflowNode) => handlesOf(n.type, n.config).find((h) => !d.edges.some((e) => e.source === n.id && e.handle === h));
export const slug = (text: string, i: number) => { const s = text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 30); return s || `field_${i + 1}`; };
