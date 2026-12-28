import type { NodeType, WorkflowDefinition } from '@omniai/shared';
import { starterConfig } from './meta';

type T = (key: string) => string;
type Step = [id: string, type: NodeType, x: number, y: number, config?: Record<string, unknown>];
const make = (steps: Step[], lines: [string, string, string?][]): WorkflowDefinition => ({
  nodes: steps.map(([id, type, x, y, config]) => ({ id, type, name: '', position: { x: x * 340, y: y * 170 }, config: { ...starterConfig(type), ...config }, onError: 'stop', retries: 0 })),
  edges: lines.map(([source, target, handle = 'out']) => ({ id: `${source}-${handle}-${target}`, source, handle, target })), settings: { dailyCredits: 300 },
});
const ask = (key: string, label: string, type = 'text', required = true) => ({ key, label, type, required, options: [] });

/** Ready-made workflows in the language of the interface. What is missing in them, such as an account, is asked for when publishing. */
export const TEMPLATES: { key: 'order' | 'sort' | 'reply' | 'morning' | 'sheet'; build: (t: T) => WorkflowDefinition }[] = [
  { key: 'order', build: (t) => make([
    ['start', 'form', 0, 0, { title: t('order.title'), intro: t('order.intro'), thanks: t('order.thanks'), fields: [ask('name', t('q.name')), ask('phone', t('q.phone'), 'phone'), ask('order', t('q.order'), 'long')] }],
    ['contact', 'contact', 1, 0, { phone: '{{trigger.phone}}', name: '{{trigger.name}}', tags: t('order.tag') }], ['notify', 'notify', 2, 0, { text: `${t('order.news')} {{trigger.name}} ({{trigger.phone}}): {{trigger.order}}` }],
  ], [['start', 'contact'], ['contact', 'notify']]) },
  { key: 'sort', build: (t) => make([
    ['start', 'whatsapp_in', 0, 1, { quiet: false }], ['ai_classify', 'ai_classify', 1, 1, { text: '{{trigger.text}}', categories: [{ id: 'cat_1', name: t('sort.order'), description: t('sort.orderWhen') }, { id: 'cat_2', name: t('sort.complaint'), description: t('sort.complaintWhen') }] }],
    ['ai_extract', 'ai_extract', 2, 0, { text: '{{trigger.text}}', fields: [{ key: 'product', description: t('sort.product'), type: 'text' }, { key: 'quantity', description: t('sort.quantity'), type: 'number' }] }],
    ['notify', 'notify', 3, 0, { text: `${t('order.news')} {{trigger.name}}: {{ai_extract.product}}, {{ai_extract.quantity}}` }], ['notify_2', 'notify', 2, 1.2, { text: `${t('sort.complaint')}: {{trigger.name}} {{trigger.phone}}: {{trigger.text}}`, to: 'everyone' }],
  ], [['start', 'ai_classify'], ['ai_classify', 'ai_extract', 'cat_1'], ['ai_extract', 'notify'], ['ai_classify', 'notify_2', 'cat_2']]) },
  { key: 'reply', build: (t) => make([
    ['start', 'form', 0, 0, { title: t('reply.title'), thanks: t('reply.thanks'), fields: [ask('name', t('q.name')), ask('email', t('q.email'), 'email'), ask('question', t('q.question'), 'long')] }],
    ['ai_text', 'ai_text', 1, 0, { prompt: `${t('reply.prompt')}\n\n{{trigger.question}}`, instructions: t('reply.instructions') }], ['approval', 'approval', 2, 0, { message: `${t('reply.ask')} {{trigger.name}} ({{trigger.email}})\n\n{{ai_text.text}}` }],
    ['email', 'email', 3, 0, { to: '{{trigger.email}}', subject: t('reply.subject'), body: '{{ai_text.text}}' }],
  ], [['start', 'ai_text'], ['ai_text', 'approval'], ['approval', 'email', 'yes']]) },
  { key: 'morning', build: (t) => make([
    ['start', 'schedule', 0, 0, { every: 'week', weekdays: [0, 1, 2, 3, 4], time: '08:00' }], ['ai_text', 'ai_text', 1, 0, { prompt: t('morning.prompt'), length: 'short' }], ['notify', 'notify', 2, 0, { text: '{{ai_text.text}}', to: 'everyone' }],
  ], [['start', 'ai_text'], ['ai_text', 'notify']]) },
  { key: 'sheet', build: (t) => make([
    ['start', 'form', 0, 0, { title: t('order.title'), thanks: t('order.thanks'), fields: [ask('name', t('q.name')), ask('phone', t('q.phone'), 'phone'), ask('order', t('q.order'), 'long')] }],
    ['google_sheets', 'google_sheets', 1, 0, { values: [{ key: t('sheet.date'), value: '{{now}}' }, { key: t('q.name'), value: '{{trigger.name}}' }, { key: t('q.phone'), value: '{{trigger.phone}}' }, { key: t('q.order'), value: '{{trigger.order}}' }] }],
    ['telegram', 'telegram', 2, 0, { text: `${t('order.news')} {{trigger.name}}: {{trigger.order}}` }],
  ], [['start', 'google_sheets'], ['google_sheets', 'telegram']]) },
];
export const empty = (): WorkflowDefinition => ({ nodes: [], edges: [], settings: { dailyCredits: 300 } });
