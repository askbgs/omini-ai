import type { AiProvider, AiSettings, ChatMessage, ToolDefinition } from '@omniai/ai';
import type { AiModel, Tx } from '@omniai/database';
import type { AgentConfig, RunSource, StepTool } from '@omniai/shared';
import { readWebPage, safeFetch } from '@omniai/shared/server';
import { z } from 'zod';
import type { OrgContext } from '../../common/context.js';
import { calculate } from './calculator.js';

/** Everything a run has to remember between tool calls, and across a wait for approval. Stored as JSON. */
export interface RunState {
  messages: ChatMessage[];
  turns: number;
  /** Text from outside the workspace has been read. It may contain planted instructions. */
  tainted: boolean;
  /** Sites the person or the agent's author named, and pages that a web search returned. */
  hosts: string[];
  urls: string[];
  emails: number;
  pending: { stepId: string; callId: string; name: string; args: unknown }[];
  /** Short names a personal assistant gave to things it listed, such as m1 for a mail, so that a model never has to copy long ids. */
  refs?: Record<string, Record<string, unknown>>;
}

/** What makes an agent somebody's personal assistant. The assistant module fills this in, so agents know nothing about calendars or mail. */
export interface PersonalAgent {
  /** Its settings, taken from the person's own page instead of a stored version. */
  config(tx: Tx, ctx: OrgContext): Promise<AgentConfig>;
  prompt(tx: Tx, ctx: OrgContext): Promise<string[]>;
  tools(run: ToolRun): Promise<Tool[]>;
}

/** Money is shared with the parent, so a chain of agents cannot spend more than the first one may. */
export class Budget {
  spent = 0n;
  constructor(private readonly limit: bigint, private readonly parent?: Budget) {}
  get left(): bigint {
    const own = this.limit - this.spent;
    return this.parent && this.parent.left < own ? this.parent.left : own;
  }
  spend(amount: bigint) { this.spent += amount; this.parent?.spend(amount); }
}

export interface ToolRun {
  ctx: OrgContext; config: AgentConfig; state: RunState; sources: RunSource[]; signal: AbortSignal;
  provider: AiProvider; settings: AiSettings; model: AiModel; privateHosts: string[];
  delegates: { id: string; name: string; description: string }[];
  search(query: string): Promise<{ passages: { documentId: string; documentName: string; url: string | null; location: string | null; content: string; similarity: number }[] }>;
  searchWeb(query: string): Promise<{ text: string; found: { url: string; title: string; excerpt: string }[] }>;
  remember(fact: string): Promise<string>;
  email(stepId: string, input: { to: string; subject: string; body: string }): Promise<string>;
  delegate(id: string, task: string): Promise<string>;
  audit(action: 'agent.api_called', metadata: Record<string, string>): Promise<void>;
}

export interface Tool<T = unknown> {
  key: StepTool;
  definition: ToolDefinition;
  schema: z.ZodType<T>;
  needsApproval(args: T, run: ToolRun): boolean;
  /** What a person sees of this call, when the plain arguments would not tell them enough to decide. */
  shown?(args: T, run: ToolRun): object;
  execute(args: T, run: ToolRun, stepId: string): Promise<string>;
}

/** Shown to the model as an ordinary result, so it can correct itself. */
export class ToolError extends Error { override readonly name = 'ToolError'; }

export function tool<S extends z.ZodType>(key: StepTool, name: string, description: string, schema: S, o: Pick<Tool<z.output<S>>, 'execute'> & Partial<Pick<Tool<z.output<S>>, 'needsApproval' | 'shown'>>): Tool {
  const { $schema: _, ...parameters } = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>;
  return { key, schema, definition: { name, description, parameters }, needsApproval: o.needsApproval ?? (() => false), shown: o.shown, execute: o.execute } as Tool as never;
}

export const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n[cut: the rest is ${text.length - max} characters longer]` : text);
const plainUrl = (url: string) => { try { const u = new URL(url); u.hash = ''; return u.href; } catch { return url; } };

/** Host names a trusted text mentions, with or without https:// in front. */
export const hostsIn = (text: string): string[] => [...new Set(text.toLowerCase().match(/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?|\blocalhost:\d+/g) ?? [])];

export function cite(sources: RunSource[], source: Omit<RunSource, 'n'>): number {
  const known = sources.find((s) => (source.documentId ? s.documentId === source.documentId && s.location === source.location && s.excerpt === source.excerpt : s.url === source.url));
  if (known) return known.n;
  sources.push({ ...source, n: sources.length + 1 });
  return sources.length;
}

/**
 * The tool registry. An agent only gets the tools its author switched on, and every call is checked
 * again here when it runs: what the model asks for is a request, never a permission.
 */
export function toolsFor(run: ToolRun, options: { child: boolean }): Map<string, Tool> {
  const { config } = run;
  const on = new Set(config.tools);
  const tools: Tool[] = [];

  if (config.knowledgeBaseIds.length) tools.push(tool('knowledge', 'search_knowledge',
    'Searches the documents in the knowledge base. Use it before answering anything the documents may cover. Write the query in the language the documents are likely to use, and search again with other words if the first try finds nothing.',
    z.object({ query: z.string().trim().min(1).max(1000) }), {
      async execute({ query }) {
        const { passages } = await run.search(query);
        if (!passages.length) return 'Nothing found.';
        return passages.map((p) => {
          const n = cite(run.sources, { title: p.documentName, url: p.url, documentId: p.documentId, location: p.location, similarity: p.similarity, excerpt: p.content.slice(0, 300) });
          return `[${n}] ${p.documentName}${p.location ? `, ${p.location}` : ''}\n${p.content}`;
        }).join('\n\n');
      },
    }));

  if (on.has('web_search')) tools.push(tool('web_search', 'search_web', 'Searches the internet for current information. Returns a summary and the pages it came from.', z.object({ query: z.string().trim().min(1).max(400) }), {
    async execute({ query }) {
      const { text, found } = await run.searchWeb(query);
      run.state.tainted = true;
      if (!found.length) return text ? `No pages were returned, so this is not verified:\n${clip(text, 4000)}` : 'Nothing found.';
      const list = found.map((f) => {
        run.state.urls.push(plainUrl(f.url));
        const n = cite(run.sources, { title: f.title, url: f.url, documentId: null, location: null, similarity: null, excerpt: f.excerpt.slice(0, 300) });
        return `[${n}] ${f.title}\n${f.url}\n${f.excerpt.slice(0, 1200)}`;
      });
      return `${clip(text, 4000)}\n\nPages:\n${list.join('\n\n')}`;
    },
  }));

  if (on.has('web_page')) tools.push(tool('web_page', 'read_web_page', 'Reads the text of one public web page.', z.object({ url: z.url({ protocol: /^https?$/ }).max(2000) }), {
    // An address the model made up, or found in a page, could carry private data out in its text.
    needsApproval: ({ url }, r) => !r.state.urls.includes(plainUrl(url)) && !r.state.hosts.includes(new URL(url).host),
    async execute({ url }) {
      // A trusted site can forward to anywhere, so only addresses a search returned may lead to another site.
      const site = (host: string) => host.split('.').slice(-2).join('.');
      const allow = run.state.urls.includes(plainUrl(url)) ? undefined : (u: URL) => site(u.host) === site(new URL(url).host);
      const page = await readWebPage(url, { signal: run.signal, privateHosts: run.privateHosts, ...(allow && { allow }) });
      run.state.tainted = true;
      const n = cite(run.sources, { title: page.title, url: page.url, documentId: null, location: null, similarity: null, excerpt: page.text.slice(0, 300) });
      return `[${n}] ${page.title}\n${clip(page.text, 24_000)}`;
    },
  }));

  if (on.has('calculator')) tools.push(tool('calculator', 'calculate', 'Works out an arithmetic expression exactly. Supports + - * / % ^, brackets, sqrt, abs, round(x, digits), floor, ceil, min, max, ln, log and pi. % is the remainder: write 15 percent of 200 as 200*15/100.',
    z.object({ expression: z.string().trim().min(1).max(500) }), {
      async execute({ expression }) {
        try { return String(calculate(expression)); } catch (e) { throw new ToolError(`Cannot work this out: ${(e as Error).message}`); }
      },
    }));

  if (on.has('memory')) tools.push(tool('memory', 'remember', 'Saves one lasting fact or preference about this person for future conversations. Never save passwords, card numbers or other secrets.', z.object({ fact: z.string().trim().min(3).max(500) }), {
    // Otherwise a web page could plant a "memory" that steers every later conversation.
    needsApproval: (_, r) => r.state.tainted,
    execute: ({ fact }) => run.remember(fact),
  }));

  if (on.has('email')) tools.push(tool('email', 'email_member', 'Sends an email to a member of this workspace. Nobody else can be written to. The person always has to approve it first.',
    z.object({ to: z.email().max(254), subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(10_000) }), {
      needsApproval: () => true,
      execute: (input, _, stepId) => run.email(stepId, input),
    }));

  if (on.has('api')) tools.push(tool('api', 'call_api', `Calls a web API. Only these servers are allowed: ${config.apiHosts.join(', ')}. Anything other than GET changes data, so the person has to approve it first.`,
    z.object({ method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']), url: z.url({ protocol: /^https?$/ }).max(4000), json: z.string().max(50_000).describe('Request body as JSON text').optional() }), {
      needsApproval: ({ method }) => method !== 'GET',
      async execute({ method, url, json }) {
        const allow = (u: URL) => config.apiHosts.includes(u.hostname) || run.privateHosts.includes(u.host);
        if (!allow(new URL(url))) throw new ToolError(`This server is not allowed. Allowed: ${config.apiHosts.join(', ')}`);
        if (json) try { JSON.parse(json); } catch { throw new ToolError('The body is not valid JSON.'); }
        const res = await safeFetch(url, { method, allow, signal: run.signal, privateHosts: run.privateHosts, maxBytes: 1_000_000, headers: { accept: 'application/json, text/*;q=0.8', ...(json && { 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : json });
        run.state.tainted = true;
        if (method !== 'GET') await run.audit('agent.api_called', { method, host: new URL(url).host, status: String(res.status) });
        if (res.body.includes(0)) throw new ToolError(`Status ${res.status}, but the reply is not text.`);
        return `Status ${res.status}\n${clip(res.body.toString('utf8'), 20_000)}`;
      },
    }));

  if (run.delegates.length && !options.child) {
    const names = run.delegates.map((d, i) => (run.delegates.findIndex((o) => o.name === d.name) === i ? d.name : `${d.name} (${i + 1})`));
    tools.push(tool('delegate', 'ask_agent', `Hands a self-contained task to another agent and returns its answer. It cannot see this conversation, so include everything it needs. Agents:\n${run.delegates.map((d, i) => `- ${names[i]}: ${d.description || 'no description'}`).join('\n')}`,
      z.object({ agent: z.enum(names as [string, ...string[]]), task: z.string().trim().min(1).max(10_000) }), {
        execute: ({ agent, task }) => run.delegate(run.delegates[names.indexOf(agent)]!.id, task),
      }));
  }
  return new Map(tools.map((t) => [t.definition.name, t]));
}
