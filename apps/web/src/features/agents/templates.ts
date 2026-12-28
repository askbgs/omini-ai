import type { AgentAvatar, AgentTool } from '@omniai/shared';

/** Starting points. Names and instructions are translated, so an agent starts in the language of the person who makes it. */
export const TEMPLATES = {
  support: { avatar: 'headset', tools: ['memory'], needsKnowledge: true },
  research: { avatar: 'search', tools: ['web_search', 'web_page'], needsKnowledge: false },
  sales: { avatar: 'store', tools: ['calculator'], needsKnowledge: true },
  writer: { avatar: 'pen', tools: ['web_page', 'memory'], needsKnowledge: false },
  tutor: { avatar: 'graduation', tools: ['calculator', 'memory'], needsKnowledge: false },
} satisfies Record<string, { avatar: AgentAvatar; tools: AgentTool[]; needsKnowledge: boolean }>;
export type TemplateKey = keyof typeof TEMPLATES;
export const isTemplate = (key?: string): key is TemplateKey => !!key && Object.hasOwn(TEMPLATES, key);
