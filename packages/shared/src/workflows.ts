import { z } from 'zod';
import { LOCALES } from './domain.js';

// What a workflow is. The editor and the server use the same rules, so what looks right in one is right in the other.

export const TRIGGERS = ['manual', 'schedule', 'form', 'webhook', 'whatsapp_in'] as const;
export const STEP_GROUPS = {
  ai: ['ai_text', 'ai_summarize', 'ai_classify', 'ai_extract', 'ai_translate', 'ai_agent'],
  logic: ['condition', 'switch', 'filter', 'merge', 'loop', 'delay', 'approval'],
  send: ['whatsapp_send', 'email', 'telegram', 'notify'],
  data: ['google_sheets', 'google_drive', 'contact', 'document', 'postgres', 'http', 'n8n'],
} as const;
export type TriggerType = (typeof TRIGGERS)[number];
export type StepType = (typeof STEP_GROUPS)[keyof typeof STEP_GROUPS][number];
export type NodeType = TriggerType | StepType;
export const NODE_TYPES = [...TRIGGERS, ...Object.values(STEP_GROUPS).flat()] as [NodeType, ...NodeType[]];
export const isTrigger = (type: NodeType): type is TriggerType => (TRIGGERS as readonly string[]).includes(type);

export const CONNECTION_KINDS = ['GOOGLE', 'TELEGRAM', 'RESEND', 'POSTGRES', 'HTTP', 'N8N'] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];
/** Which connections a step can use. An empty choice is allowed where `optional`. */
export const STEP_CONNECTION: Partial<Record<NodeType, { kinds: ConnectionKind[]; optional?: true }>> = {
  google_sheets: { kinds: ['GOOGLE'] }, google_drive: { kinds: ['GOOGLE'] }, telegram: { kinds: ['TELEGRAM'] }, postgres: { kinds: ['POSTGRES'] }, n8n: { kinds: ['N8N'] },
  email: { kinds: ['GOOGLE', 'RESEND'], optional: true }, http: { kinds: ['HTTP'], optional: true },
};
export const GOOGLE_SERVICES = { sheets: 'https://www.googleapis.com/auth/spreadsheets', drive: 'https://www.googleapis.com/auth/drive.file', gmail: 'https://www.googleapis.com/auth/gmail.send', calendar: 'https://www.googleapis.com/auth/calendar.events', gmail_read: 'https://www.googleapis.com/auth/gmail.readonly' } as const;
export type GoogleService = keyof typeof GOOGLE_SERVICES;
/** What a whole workspace may share. A calendar and reading mail are only ever connected by one person for themselves. */
export const SHARED_GOOGLE = ['sheets', 'drive', 'gmail'] as const;
export type SharedGoogle = (typeof SHARED_GOOGLE)[number];
export const STEP_GOOGLE: Partial<Record<NodeType, SharedGoogle>> = { google_sheets: 'sheets', google_drive: 'drive', email: 'gmail' };

export const MAX_NODES = 60;
export const MAX_LOOP = 200;
export const MAX_WORKFLOWS = 100;
export const FIELD_TYPES = ['text', 'long', 'email', 'phone', 'number', 'choice'] as const;
export const OPERATORS = ['equals', 'not_equals', 'contains', 'not_contains', 'greater', 'less', 'empty', 'not_empty'] as const;
export type Operator = (typeof OPERATORS)[number];
export const TRANSLATE_TO = ['en', 'ta', 'si', 'hi', 'ml', 'ar', 'zh', 'ja', 'ko', 'fr', 'de', 'es', 'it', 'ru'] as const;

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'invalid');
const need = (max = 20_000) => z.string().trim().min(1, 'required').max(max, 'tooLong');
const maybe = (max = 20_000) => z.string().trim().max(max, 'tooLong').default('');
const choice = z.uuid('required');
const noChoice = z.uuid().or(z.literal('')).default('');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'invalid');
const int = (min: number, max: number) => z.coerce.number({ error: 'invalid' }).int('invalid').min(min, 'invalid').max(max, 'invalid');
const zone = z.string().max(60).refine((v) => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } }, 'invalid').default('Asia/Colombo');

const fieldSchema = z.object({ key, label: need(100), type: z.enum(FIELD_TYPES).default('text'), required: z.boolean().default(false), options: z.array(z.string().trim().min(1).max(100)).max(30).default([]) })
  .refine((f) => f.type !== 'choice' || f.options.length > 0, { path: ['options'], message: 'required' });
export type WorkflowField = z.output<typeof fieldSchema>;
const fields = z.array(fieldSchema).max(20).refine((all) => new Set(all.map((f) => f.key)).size === all.length, 'invalid');
const rule = z.object({ left: need(2000), op: z.enum(OPERATORS), right: maybe(2000) }).refine((r) => r.op === 'empty' || r.op === 'not_empty' || r.right, { path: ['right'], message: 'required' });
export type Rule = z.output<typeof rule>;
const rules = { match: z.enum(['all', 'any']).default('all'), rules: z.array(rule).min(1, 'required').max(10) };
const pairs = z.array(z.object({ key: need(200), value: maybe(5000) })).max(30).default([]);

/** The settings of each kind of step, complete enough to run. Drafts may be incomplete. */
export const NODE_CONFIG = {
  manual: z.object({ fields: fields.default([]) }),
  schedule: z.object({ every: z.enum(['minutes', 'day', 'week', 'month']).default('day'), minutes: int(5, 1440).default(60), time: time.default('09:00'), weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([0]), day: int(1, 31).default(1), timezone: zone })
    .refine((s) => s.every !== 'week' || s.weekdays.length > 0, { path: ['weekdays'], message: 'required' }),
  form: z.object({ title: need(120), intro: maybe(1000), button: maybe(40), thanks: maybe(1000), fields: fields.min(1, 'required') }),
  webhook: z.object({}),
  whatsapp_in: z.object({ numberId: noChoice, words: maybe(500), quiet: z.boolean().default(true) }),

  ai_text: z.object({ instructions: maybe(8000), prompt: need(), modelId: noChoice, length: z.enum(['short', 'medium', 'long']).default('medium') }),
  ai_summarize: z.object({ text: need(), length: z.enum(['short', 'medium', 'long']).default('short'), language: z.enum(['same', ...LOCALES]).default('same') }),
  ai_classify: z.object({ text: need(), categories: z.array(z.object({ id: key, name: need(60), description: maybe(300) })).min(2, 'required').max(10) }),
  ai_extract: z.object({ text: need(), fields: z.array(z.object({ key, description: need(300), type: z.enum(['text', 'number', 'date', 'yesno']).default('text') })).min(1, 'required').max(20) }),
  ai_translate: z.object({ text: need(), language: z.enum(TRANSLATE_TO).default('ta') }),
  ai_agent: z.object({ agentId: choice, task: need() }),

  condition: z.object(rules),
  switch: z.object({ value: need(2000), cases: z.array(z.object({ id: key, value: need(200) })).min(1, 'required').max(10) }),
  filter: z.object({ items: need(500), ...rules }),
  merge: z.object({}),
  loop: z.object({ items: need(500), max: int(1, MAX_LOOP).default(50) }),
  delay: z.object({ amount: int(1, 1000).default(1), unit: z.enum(['minutes', 'hours', 'days']).default('hours') }).refine((d) => d.unit !== 'days' || d.amount <= 30, { path: ['amount'], message: 'invalid' }),
  approval: z.object({ message: need(4000), hours: int(1, 720).default(72) }),

  whatsapp_send: z.object({ numberId: choice, to: need(200), mode: z.enum(['text', 'template']).default('text'), text: maybe(4000), templateId: noChoice, params: z.array(z.string().max(1000)).max(20).default([]) })
    .refine((c) => c.mode !== 'text' || c.text, { path: ['text'], message: 'required' }).refine((c) => c.mode !== 'template' || c.templateId, { path: ['templateId'], message: 'required' }),
  email: z.object({ connectionId: noChoice, to: need(300), subject: need(300), body: need() }),
  telegram: z.object({ connectionId: choice, chatId: need(100), text: need(4000) }),
  notify: z.object({ text: need(500), to: z.enum(['managers', 'everyone']).default('managers') }),

  google_sheets: z.object({ connectionId: choice, action: z.enum(['append', 'find', 'update']).default('append'), spreadsheet: need(500), sheet: maybe(100), matchColumn: maybe(200), matchValue: maybe(1000), values: pairs })
    .refine((c) => c.action === 'find' || c.values.length > 0, { path: ['values'], message: 'required' }).refine((c) => c.action !== 'update' || c.matchColumn, { path: ['matchColumn'], message: 'required' }),
  google_drive: z.object({ connectionId: choice, name: need(200), content: need(200_000), format: z.enum(['document', 'text']).default('document') }),
  contact: z.object({ phone: need(200), name: maybe(200), email: maybe(300), tags: maybe(500), notes: maybe(2000), optIn: z.boolean().default(false), optInSource: maybe(200) })
    .refine((c) => !c.optIn || c.optInSource, { path: ['optInSource'], message: 'required' }),
  document: z.object({ name: need(200), content: need(200_000) }),
  postgres: z.object({ connectionId: choice, query: need(8000).refine((q) => !q.includes('{{'), 'queryBlanks'), params: z.array(z.string().max(5000)).max(20).default([]) }),
  http: z.object({ connectionId: noChoice, method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'), url: need(2000).refine((u) => /^https?:\/\/[^/?#{]+([/?#]|$)/.test(u), 'url'), headers: pairs, body: z.enum(['none', 'fields', 'text']).default('none'), fields: pairs, text: maybe(50_000) }),
  n8n: z.object({ connectionId: choice, path: need(300), workflowName: maybe(200), values: pairs }),
} satisfies Record<NodeType, z.ZodType>;
export type NodeConfig<T extends NodeType> = z.output<(typeof NODE_CONFIG)[T]>;

const node = z.object({
  id: key, type: z.enum(NODE_TYPES), name: z.string().trim().max(80).default(''), position: z.object({ x: z.number().min(-1e6).max(1e6), y: z.number().min(-1e6).max(1e6) }),
  config: z.record(z.string().max(60), z.unknown()).default({}),
  /** After a failure: end the run, or carry on without a result. */
  onError: z.enum(['stop', 'continue']).default('stop'), retries: int(0, 3).default(0),
});
const edge = z.object({ id: z.string().min(1).max(120), source: key, handle: z.string().min(1).max(40).default('out'), target: key });
export const workflowDefinitionSchema = z.object({ nodes: z.array(node).max(MAX_NODES), edges: z.array(edge).max(200), settings: z.object({ dailyCredits: int(1, 100_000).default(300) }).default({ dailyCredits: 300 }) })
  .refine((d) => new Set(d.nodes.map((n) => n.id)).size === d.nodes.length && JSON.stringify(d).length <= 400_000, 'invalid');
export type WorkflowDefinition = z.output<typeof workflowDefinitionSchema>;
export type WorkflowNode = WorkflowDefinition['nodes'][number];
export type WorkflowEdge = WorkflowDefinition['edges'][number];

const name = z.string().trim().min(1, 'required').max(80, 'tooLong');
export const workflowCreateSchema = z.object({ name, description: maybe(300), definition: workflowDefinitionSchema });
export const workflowUpdateSchema = z.object({ name: name.optional(), description: z.string().trim().max(300, 'tooLong').optional(), definition: workflowDefinitionSchema.optional(), /** The revision the change is based on. */ revision: z.number().int().optional() });
export const workflowActiveSchema = z.object({ active: z.boolean() });
export const workflowExecuteSchema = z.object({ input: z.record(z.string().max(60), z.unknown()).default({}), draft: z.boolean().default(false) });
export const workflowRunListSchema = z.object({ workflowId: z.uuid().optional(), status: z.enum(['RUNNING', 'WAITING', 'COMPLETE', 'FAILED', 'STOPPED']).optional(), cursor: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(30) });
export const workflowDecisionSchema = z.object({ approve: z.boolean() });
export const formSubmitSchema = z.object({ values: z.record(z.string().max(60), z.string().max(5000)), /** Invisible to people. Whoever fills it in is a machine. */ website: z.string().max(500).default('') });

export type RunStatusW = 'RUNNING' | 'WAITING' | 'COMPLETE' | 'FAILED' | 'STOPPED';
export type StepStatusW = 'RUNNING' | 'LOOPING' | 'WAITING' | 'COMPLETE' | 'FAILED';
export interface WorkflowItem {
  id: string; name: string; description: string; trigger: TriggerType | null; version: number; isActive: boolean; changed: boolean; nextRunAt: string | null; lastRun: { status: RunStatusW; at: string } | null; updatedAt: string; canManage: boolean;
}
export interface WorkflowDetail extends WorkflowItem { definition: WorkflowDefinition; revision: number; publicToken: string; /** Asked for before a run by hand. */ published: WorkflowDefinition | null }
export interface WorkflowStepItem {
  id: string; nodeId: string; iteration: number; type: NodeType; name: string; status: StepStatusW; handle: string | null; input: unknown; output: unknown; errorCode: string | null; errorText: string | null; attempts: number; credits: number;
  fileUrl: string | null; decidedBy: string | null; wakeAt: string | null; startedAt: string; durationMs: number | null;
}
export interface WorkflowRunItem { id: string; workflowId: string; workflowName: string; version: number | null; trigger: TriggerType; status: RunStatusW; errorCode: string | null; errorText: string | null; credits: number; waitingFor: 'approval' | 'time' | null; createdAt: string; durationMs: number | null }
export interface WorkflowRunDetail extends WorkflowRunItem { input: unknown; steps: WorkflowStepItem[]; definition: WorkflowDefinition; canRetry: boolean }
export interface PublicForm { title: string; intro: string; button: string; thanks: string; fields: WorkflowField[] }
export interface WorkflowIssue { nodeId: string | null; code: string; field?: string; detail?: string }

// --- Connections ---
const host = z.string().trim().toLowerCase().max(253).regex(/^(?!.*\.\.)[a-z0-9.-]+\.[a-z][a-z0-9-]*(:\d+)?$/, 'host');
const secret = z.string().trim().min(1, 'required').max(2000, 'tooLong');
/** Test hosts have a port and are refused later unless they are allowed. */
const site = z.string().trim().max(300).transform((v) => v.replace(/\/+$/, '')).pipe(z.url({ protocol: /^https?$/, error: 'url' }));
export const connectionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('TELEGRAM'), token: z.string().trim().regex(/^\d{5,20}:[\w-]{20,80}$/, 'invalid') }),
  z.object({ kind: z.literal('RESEND'), apiKey: z.string().trim().regex(/^re_\w{8,}$/, 'invalid').max(200), fromName: name, fromAddress: z.email('email').max(254) }),
  z.object({ kind: z.literal('POSTGRES'), name, host: z.string().trim().min(1, 'required').max(253), port: int(1, 65_535).default(5432), database: secret, user: secret, password: secret, /** Checks the server's certificate. */ verify: z.boolean().default(true) }),
  z.object({ kind: z.literal('HTTP'), name, host, auth: z.enum(['bearer', 'basic', 'header']).default('bearer'), user: maybe(200), header: z.string().trim().regex(/^[A-Za-z0-9-]*$/, 'invalid').max(60).default(''), secret })
    .refine((c) => c.auth !== 'basic' || c.user, { path: ['user'], message: 'required' }).refine((c) => c.auth !== 'header' || c.header, { path: ['header'], message: 'required' }),
  z.object({ kind: z.literal('N8N'), url: site, apiKey: secret }),
]);
export const googleStartSchema = z.object({ services: z.array(z.enum(SHARED_GOOGLE)).min(1, 'required') });
export const googleAppSchema = z.object({ clientId: z.string().trim().regex(/^[\w-]+\.apps\.googleusercontent\.com$/, 'googleClientId'), clientSecret: z.string().trim().min(10, 'required').max(200) });
export interface ConnectionItem { id: string; kind: ConnectionKind; name: string; account: string; status: 'CONNECTED' | 'ERROR'; errorCode: string | null; services: SharedGoogle[]; lastUsedAt: string | null; createdAt: string; usedBy: string[] }
export interface IntegrationsOverview { connections: ConnectionItem[]; googleReady: boolean; encryptionReady: boolean; whatsapp: number }
export const googleLoginSchema = z.object({ on: z.boolean() });
export interface AdminGoogleOverview { /** People can sign in with Google. */ login: boolean; loginRedirectUrl: string; clientId: string | null; hint: string | null; redirectUrl: string; encryptionReady: boolean }
export interface N8nWorkflow { path: string; name: string }
export interface TelegramChat { id: string; name: string }

// --- Reading a workflow ---

/** The ways out of a step. */
export function handlesOf(type: NodeType, config: Record<string, unknown>): string[] {
  const ids = (list: unknown) => (Array.isArray(list) ? list.map((c) => (c as { id?: string } | null)?.id).filter((x): x is string => !!x) : []);
  switch (type) {
    case 'condition': return ['yes', 'no'];
    case 'approval': return ['yes', 'no'];
    case 'loop': return ['each', 'done'];
    case 'ai_classify': return [...ids(config.categories), 'other'];
    case 'switch': return [...ids(config.cases), 'other'];
    default: return ['out'];
  }
}
/** Where a run goes on when a step failed and the author chose to carry on. */
export const handleAfterError = (type: NodeType) => (['condition', 'approval'].includes(type) ? 'no' : type === 'loop' ? 'done' : ['switch', 'ai_classify'].includes(type) ? 'other' : 'out');

/** Every step that can be reached from here, along one way out or all of them. */
export function after(d: WorkflowDefinition, from: string, handle?: string): Set<string> {
  const found = new Set<string>(), queue = d.edges.filter((e) => e.source === from && (!handle || e.handle === handle)).map((e) => e.target);
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) if (!found.has(id)) { found.add(id); queue.push(...d.edges.filter((e) => e.source === id).map((e) => e.target)); }
  return found;
}
/** The steps a loop repeats: everything after "each", up to where nothing follows. */
export const loopBody = (d: WorkflowDefinition, loopId: string) => after(d, loopId, 'each');
/** Steps whose results exist by the time this one runs. */
export function before(d: WorkflowDefinition, id: string): Set<string> {
  const found = new Set<string>(), queue = d.edges.filter((e) => e.target === id).map((e) => e.source);
  for (let s = queue.pop(); s !== undefined; s = queue.pop()) if (!found.has(s)) { found.add(s); queue.push(...d.edges.filter((e) => e.target === s).map((e) => e.source)); }
  return found;
}

export const BLANK = /\{\{\s*([^{}]{1,200}?)\s*\}\}/g;
export const WORDS = ['trigger', 'item', 'item_number', 'today', 'now'] as const;
const textsIn = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(textsIn) : value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : []);

/** Everything that keeps a workflow from being published. Empty means it can run. */
export function checkWorkflow(d: WorkflowDefinition): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  const nodes = new Map(d.nodes.map((n) => [n.id, n]));
  const triggers = d.nodes.filter((n) => isTrigger(n.type));
  if (triggers.length !== 1) issues.push({ nodeId: null, code: triggers.length ? 'manyTriggers' : 'noTrigger' });
  if (d.nodes.length === triggers.length) issues.push({ nodeId: null, code: 'noSteps' });
  for (const e of d.edges) {
    const source = nodes.get(e.source), target = nodes.get(e.target);
    if (!source || !target || isTrigger(target.type) || !handlesOf(source.type, source.config).includes(e.handle)) issues.push({ nodeId: source?.id ?? null, code: 'badLine' });
  }
  for (const n of d.nodes) if (after(d, n.id).has(n.id)) { issues.push({ nodeId: n.id, code: 'circle' }); return issues; }
  const reached = triggers[0] ? after(d, triggers[0].id) : new Set<string>();
  const loops = d.nodes.filter((n) => n.type === 'loop').map((n) => ({ id: n.id, body: loopBody(d, n.id), done: after(d, n.id, 'done') }));
  for (const loop of loops) {
    if (!loop.body.size) issues.push({ nodeId: loop.id, code: 'emptyLoop' });
    for (const id of loop.body) {
      if (nodes.get(id)?.type === 'loop') issues.push({ nodeId: id, code: 'nestedLoop' });
      else if (loop.done.has(id) || d.edges.some((e) => e.target === id && !loop.body.has(e.source) && !(e.source === loop.id && e.handle === 'each'))) issues.push({ nodeId: id, code: 'loopCrossed' });
    }
  }
  for (const n of d.nodes) {
    if (!isTrigger(n.type) && !reached.has(n.id)) issues.push({ nodeId: n.id, code: 'notConnected' });
    const parsed = NODE_CONFIG[n.type].safeParse(n.config);
    if (!parsed.success) for (const i of parsed.error.issues) issues.push({ nodeId: n.id, code: 'field', field: i.path.join('.'), detail: /^[a-zA-Z]+$/.test(i.message) ? i.message : 'required' });
    const earlier = before(d, n.id), inLoop = loops.find((l) => l.body.has(n.id));
    // A filter looks at its own list one item at a time.
    const words = new Set<string>(['trigger', 'today', 'now', ...(inLoop || n.type === 'filter' ? ['item', 'item_number'] : [])]);
    const hidden = new Set(loops.filter((l) => l !== inLoop).flatMap((l) => [...l.body]));
    const unknown = new Set(textsIn(n.config).flatMap((t) => [...t.matchAll(BLANK)].map((m) => m[1]!.split(/[.[]/)[0]!.trim())).filter((r) => !words.has(r) && (!earlier.has(r) || hidden.has(r))));
    for (const r of unknown) issues.push({ nodeId: n.id, code: 'unknownData', detail: r });
  }
  return issues;
}

// --- Blanks ---

/** Reads "customer.items[0].name" from plain data. Only what the data itself holds: nothing inherited, no code. */
export function lookUp(data: unknown, path: string): unknown {
  let value = data;
  for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part.trim())) return undefined;
    value = (value as Record<string, unknown>)[part.trim()];
  }
  return value;
}
export const asText = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v));
/** Fills in the blanks once. What was filled in is never read again as a blank. */
export const fill = (template: string, data: unknown, shape: (v: unknown) => string = asText): string => template.replace(BLANK, (_, path: string) => shape(lookUp(data, path)));
/** Like fill, but a text that is nothing except one blank keeps the kind of its value, such as a list. */
export function pick(template: string, data: unknown): unknown {
  const only = /^\{\{\s*([^{}]{1,200}?)\s*\}\}$/.exec(template.trim());
  return only ? lookUp(data, only[1]!) : fill(template, data);
}

const number = (v: string) => { const n = Number(v.trim().replace(/(?<=\d),(?=\d{3}(\D|$))/g, '')); return v.trim() !== '' && Number.isFinite(n) ? n : null; };
export function passes(match: 'all' | 'any', list: Rule[], data: unknown): boolean {
  const one = (r: Rule) => {
    const a = fill(r.left, data).trim(), b = fill(r.right, data).trim(), x = number(a), y = number(b), la = a.toLowerCase(), lb = b.toLowerCase();
    const same = x !== null && y !== null ? x === y : la === lb;
    // Dates written as 2026-12-28 compare correctly as text.
    const order = x !== null && y !== null ? x - y : la < lb ? -1 : la > lb ? 1 : 0;
    switch (r.op) {
      case 'equals': return same;
      case 'not_equals': return !same;
      case 'contains': return b !== '' && la.includes(lb);
      case 'not_contains': return b === '' || !la.includes(lb);
      case 'greater': return a !== '' && b !== '' && order > 0;
      case 'less': return a !== '' && b !== '' && order < 0;
      case 'empty': return a === '' || a === '[]' || a === '{}';
      case 'not_empty': return !(a === '' || a === '[]' || a === '{}');
    }
  };
  return match === 'all' ? list.every(one) : list.some(one);
}

// --- What happens next ---

export interface DoneStep { nodeId: string; iteration: number; status: StepStatusW; handle: string | null; output: unknown }
export interface Plan { ready: { nodeId: string; iteration: number }[]; waiting: boolean; /** Loops whose last round is over. */ finished: string[]; done: boolean }
const at = (nodeId: string, iteration: number) => `${nodeId}:${iteration}`;

/**
 * Works out from the finished steps which ones come next. A step waits until every line into it is settled, and runs if at
 * least one of them was taken. Nothing else decides the order, so a run can be picked up again anywhere, at any time.
 */
export function plan(d: WorkflowDefinition, steps: DoneStep[]): Plan {
  const known = new Map(steps.map((s) => [at(s.nodeId, s.iteration), s]));
  const loopOf = new Map<string, string>();
  for (const n of d.nodes) if (n.type === 'loop') for (const id of loopBody(d, n.id)) loopOf.set(id, n.id);
  const settled = new Map<string, 'taken' | 'skipped' | 'open'>();
  const result: Plan = { ready: [], waiting: steps.some((s) => s.status === 'WAITING'), finished: [], done: false };

  /** Whether this step has finished, will never run, or is still open. */
  const state = (id: string, iteration: number): 'taken' | 'skipped' | 'open' => {
    const k = at(id, iteration), cached = settled.get(k);
    if (cached) return cached;
    const step = known.get(k);
    let value: 'taken' | 'skipped' | 'open' = 'open';
    if (step) value = step.status === 'COMPLETE' || (step.status === 'FAILED' && step.handle !== null) ? 'taken' : 'open';
    else {
      const lines = d.edges.filter((e) => e.target === id).map((e) => line(e, iteration, loopOf.get(id)));
      if (lines.every((l) => l === 'skipped')) value = d.nodes.some((n) => n.id === id && isTrigger(n.type)) ? 'taken' : 'skipped';
      else if (!lines.includes('open')) result.ready.push({ nodeId: id, iteration });
    }
    settled.set(k, value);
    return value;
  };
  const line = (e: WorkflowEdge, iteration: number, loop: string | undefined): 'taken' | 'skipped' | 'open' => {
    if (e.source === loop) return 'taken';
    const s = state(e.source, iteration);
    if (s !== 'taken') return s;
    const step = known.get(at(e.source, iteration));
    return !step || step.handle === e.handle ? 'taken' : 'skipped';
  };

  let open = false;
  for (const n of d.nodes) if (!loopOf.has(n.id) && state(n.id, -1) === 'open') open = true;
  for (const s of steps) if (s.status === 'LOOPING') {
    const count = (s.output as { count: number }).count, body = [...loopBody(d, s.nodeId)];
    let round = 0;
    while (round < count && body.map((id) => state(id, round)).every((x) => x !== 'open')) round++;
    if (round >= count) result.finished.push(s.nodeId);
  }
  result.done = !open;
  return result;
}

/** What a loop hands on: one entry per round, from the last step or steps in it. */
export function loopResults(d: WorkflowDefinition, loopId: string, steps: DoneStep[], count: number): unknown[] {
  const body = loopBody(d, loopId), last = [...body].filter((id) => !d.edges.some((e) => e.source === id));
  return Array.from({ length: count }, (_, i) => {
    const found = last.flatMap((id) => { const s = steps.find((x) => x.nodeId === id && x.iteration === i && x.status === 'COMPLETE'); return s ? [[id, s.output] as const] : []; });
    return last.length === 1 ? (found[0]?.[1] ?? null) : Object.fromEntries(found);
  });
}

// --- Time ---

const parts = (date: Date, timeZone: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date).map((x) => [x.type, Number(x.value)]));
  return { y: p.year!, m: p.month!, d: p.day!, utc: Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) };
};
/** The moment a clock on the wall there shows this time. */
export function zoned(y: number, m: number, d: number, hhmm: string, timeZone: string): Date {
  const [h, min] = hhmm.split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, m - 1, d, h, min);
  let t = wall;
  for (let i = 0; i < 2; i++) t += wall - parts(new Date(t), timeZone).utc; // the second pass is for the days when clocks change
  return new Date(t);
}
export function nextTime(s: NodeConfig<'schedule'>, from: Date): Date {
  if (s.every === 'minutes') return new Date(from.getTime() + s.minutes * 60_000);
  const today = parts(from, s.timezone);
  for (let i = 0; i < 400; i++) {
    const day = new Date(Date.UTC(today.y, today.m - 1, today.d + i));
    const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
    if (s.every === 'week' && !s.weekdays.includes((day.getUTCDay() + 6) % 7)) continue;
    if (s.every === 'month' && day.getUTCDate() !== Math.min(s.day, last)) continue; // the 31st means the last day of a shorter month
    const t = zoned(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), s.time, s.timezone);
    if (t > from) return t;
  }
  throw new Error('no next time');
}
