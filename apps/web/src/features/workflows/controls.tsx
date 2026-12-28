'use client';
import { before, FIELD_TYPES, isTrigger, lookUp, loopBody, OPERATORS, STEP_CONNECTION, STEP_GOOGLE, type AgentItem, type ChatModel, type N8nWorkflow, type NodeType, type Operator, type Rule, type TelegramChat, type WorkflowDefinition, type WorkflowField, type WorkflowNode, type WorkflowRunDetail } from '@omniai/shared';
import { Braces, Copy, Plus, RefreshCw, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { DropdownMenu } from 'radix-ui';
import { useId, useRef, type ReactNode, type Ref } from 'react';
import { Button, CheckRow, controlStyles, ErrorNote, Field, SelectField } from '@/components/ui';
import { menuBox, MenuItem } from '@/components/ui/menu';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { useNumbers, useTemplates } from '@/features/whatsapp/data';
import { cn } from '@/lib/utils';
import { useConnections, useLanguageName } from './data';
import { outputsOf, slug, type FieldSpec } from './meta';

export interface PanelContext { definition: WorkflowDefinition; node: WorkflowNode; /** The newest run, for real examples beside each piece of data. */ sample: WorkflowRunDetail | null; publicUrl: string | null; onNewAddress: () => void }
interface Piece { path: string; label: string; value: string }

/** Everything an earlier step has to offer to this one. */
export function usePieces({ definition: d, node, sample }: PanelContext): { title: string; items: Piece[] }[] {
  const t = useTranslations('wf');
  const earlier = before(d, node.id), names = (n: WorkflowNode) => n.name || t(`types.${n.type}`);
  const show = (v: unknown) => (v === undefined || v === null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v)).slice(0, 60));
  const label = (k: string, n: WorkflowNode) => { const own = (n.config.fields as WorkflowField[] | undefined)?.find((f) => f.key === k)?.label; const key = k.replace('[0]', '_first'); return own || (t.has(`out.${key}` as 'out.text') ? t(`out.${key}` as 'out.text') : k); };
  const loops = d.nodes.filter((n) => n.type === 'loop'), mine = loops.find((l) => loopBody(d, l.id).has(node.id));
  const hidden = new Set(loops.filter((l) => l !== mine).flatMap((l) => [...loopBody(d, l.id)]));
  const groups = d.nodes.filter((n) => earlier.has(n.id) && !hidden.has(n.id) && n !== mine).map((n) => {
    const root = isTrigger(n.type) ? 'trigger' : n.id, result = isTrigger(n.type) ? sample?.input : sample?.steps.find((s) => s.nodeId === n.id)?.output;
    // A web answer has its own names, which only a run can show.
    const body = n.type === 'webhook' ? 'body' : n.type === 'http' || n.type === 'n8n' ? 'data' : n.type.startsWith('google_sheets') || n.type === 'postgres' ? 'rows[0]' : null, inside = body ? lookUp(result, body) : null;
    const extra = inside && typeof inside === 'object' && !Array.isArray(inside) ? Object.keys(inside).filter((k) => /^[^.[\]{}]{1,60}$/.test(k)).slice(0, 20).map((k) => `${body}.${k}`) : [];
    return { title: names(n), items: [...outputsOf(n).map((k) => ({ path: `${root}.${k}`, label: label(k, n), value: show(lookUp(result, k)) })), ...extra.map((k) => ({ path: `${root}.${k}`, label: k.split('.').at(-1)!, value: show(lookUp(result, k)) }))] };
  }).filter((g) => g.items.length).reverse();
  const round = mine || node.type === 'filter' ? [{ title: t('thisRound'), items: [{ path: 'item', label: t('out.item'), value: '' }, { path: 'item_number', label: t('out.item_number'), value: '' }] }] : [];
  return [...round, ...groups, { title: t('time'), items: [{ path: 'today', label: t('out.today'), value: '' }, { path: 'now', label: t('out.now'), value: '' }] }];
}

function InsertData({ ctx, onPick }: { ctx: PanelContext; onPick: (blank: string) => void }) {
  const t = useTranslations('wf');
  const groups = usePieces(ctx);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild><button type="button" className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-sm font-medium text-accent hover:bg-raised [&_svg]:size-3.5"><Braces />{t('insertData')}</button></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} collisionPadding={8} className={cn(menuBox, 'max-h-[min(24rem,70vh)] w-80')}>
          {groups.map((g, i) => (
            <DropdownMenu.Group key={i}>
              <DropdownMenu.Label className="px-3 pb-1 pt-2 text-xs font-semibold text-muted [overflow-wrap:anywhere]">{g.title}</DropdownMenu.Label>
              {g.items.map((p) => <MenuItem key={p.path} className="justify-between gap-4" onSelect={() => onPick(`{{${p.path}}}`)}><span className="min-w-0 [overflow-wrap:anywhere]">{p.label}</span>{p.value && <span className="max-w-36 truncate text-xs text-muted">{p.value}</span>}</MenuItem>)}
            </DropdownMenu.Group>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A text box that data from earlier steps can be put into, wherever the cursor is. */
export function DataField({ ctx, label, hint, error, value, onChange, lines, mono, data = true, bare, placeholder }: { ctx: PanelContext; label: string; hint?: string; error?: string; value: string; onChange: (v: string) => void; lines?: boolean; mono?: boolean; data?: boolean; /** Inside a row: the label is only read out. */ bare?: boolean; placeholder?: string }) {
  const id = useId();
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const pick = (blank: string) => {
    const el = box.current, from = el?.selectionStart ?? value.length, to = el?.selectionEnd ?? value.length;
    onChange(value.slice(0, from) + blank + value.slice(to));
    // After the menu has given the focus back.
    setTimeout(() => { el?.focus(); el?.setSelectionRange(from + blank.length, from + blank.length); }, 50);
  };
  const props = { id, ref: box as Ref<never>, value, placeholder, 'aria-invalid': !!error, 'aria-describedby': hint || error ? `${id}-note` : undefined, onChange: (e: { target: { value: string } }) => onChange(e.target.value), className: cn(controlStyles, 'nodrag nowheel', lines && 'max-h-80 min-h-24 leading-relaxed [field-sizing:content]', mono && 'font-mono text-[13px]!') };
  return (
    <div className="min-w-0 space-y-1">
      <div className={cn('flex min-h-8 items-center justify-between gap-2', bare && '-my-1')}><label htmlFor={id} className={cn('text-sm font-medium', bare && 'text-muted')}>{label}</label>{data && <InsertData ctx={ctx} onPick={pick} />}</div>
      {lines ? <textarea rows={3} {...props} /> : <input type="text" autoComplete="off" {...props} />}
      {(error || hint) && <p id={`${id}-note`} className={cn('text-sm', error ? 'text-bad' : 'text-muted')}>{error || hint}</p>}
    </div>
  );
}

const Box = ({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode }) => (
  <fieldset className="min-w-0 space-y-2"><legend className="text-sm font-medium">{label}</legend>{children}{(error || hint) && <p className={cn('text-sm', error ? 'text-bad' : 'text-muted')}>{error || hint}</p>}</fieldset>
);
/** Rows that can be added and taken away. */
function Rows<T>({ list, onChange, add, blank, max, children }: { list: T[]; onChange: (l: T[]) => void; add: string; blank: () => T; max: number; children: (row: T, set: (patch: Partial<T>) => void, i: number) => ReactNode }) {
  const t = useTranslations('wf');
  return (
    <>
      {list.map((row, i) => (
        <div key={i} className="relative rounded-2xl bg-raised p-3 pr-11">
          <button type="button" aria-label={t('removeRow', { n: i + 1 })} onClick={() => onChange(list.filter((_, x) => x !== i))} className="absolute right-1.5 top-1.5 grid size-8 place-items-center rounded-lg text-muted hover:bg-line hover:text-ink [&_svg]:size-4"><X /></button>
          <div className="space-y-2.5">{children(row, (patch) => onChange(list.map((r, x) => (x === i ? { ...r, ...patch } : r))), i)}</div>
        </div>
      ))}
      {list.length < max && <Button size="sm" variant="secondary" onClick={() => onChange([...list, blank()])}><Plus />{add}</Button>}
    </>
  );
}

export function Control({ spec, ctx, value, onChange, error, setConfig }: { spec: FieldSpec; ctx: PanelContext; value: unknown; onChange: (v: unknown) => void; error?: string; setConfig: (patch: Record<string, unknown>) => void }) {
  const t = useTranslations('wf');
  const { node } = ctx, { k, kind } = spec;
  const own = `f.${node.type}_${k}`, name = t.has(own as 'f.text') ? t(own as 'f.text') : t(`f.${k}` as 'f.text');
  const label = spec.optional ? t('optional', { x: name }) : name;
  const hintKey = `h.${node.type}_${k}`, hint = spec.hint && t.has(hintKey as 'h.manual_fields') ? t(hintKey as 'h.manual_fields') : undefined;
  const list = <T,>() => (Array.isArray(value) ? (value as T[]) : []);
  const note = error && <p className="text-sm text-bad">{error}</p>;
  switch (kind) {
    case 'line': case 'area': case 'code': return <DataField ctx={ctx} label={label} hint={hint} error={error} value={String(value ?? '')} onChange={onChange} lines={kind !== 'line'} mono={kind === 'code'} data={!!spec.data} />;
    case 'number': return <Field label={label} hint={hint} error={error && 'invalid'} type="number" inputMode="numeric" min={spec.min} max={spec.max} value={String(value ?? '')} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />;
    case 'time': return <Field label={label} type="time" error={error && 'invalid'} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />;
    case 'check': return <CheckRow className="-mx-3" title={label} body={hint} checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
    case 'select': return <Choice spec={spec} label={label} hint={hint} value={String(value ?? '')} onChange={onChange} />;
    case 'timezone': return <Timezone label={label} value={String(value ?? '')} onChange={onChange} />;
    case 'weekdays': return <Box label={label} error={error}><div className="flex flex-wrap gap-1.5">{(t.raw('weekdays') as string[]).map((d, i) => { const on = list<number>().includes(i); return <button key={i} type="button" aria-pressed={on} onClick={() => onChange(on ? list<number>().filter((x) => x !== i) : [...list<number>(), i].sort())} className={cn('min-h-9 min-w-11 rounded-xl px-2.5 text-sm font-medium', on ? 'bg-fill text-on-fill' : 'bg-raised text-muted hover:text-ink')}>{d}</button>; })}</div></Box>;
    case 'pairs': return (
      <Box label={label} error={error} hint={hint}>
        <Rows list={list<{ key: string; value: string }>()} onChange={onChange} add={t('addRow')} blank={() => ({ key: '', value: '' })} max={30}>
          {(r, set) => <><Field label={t(node.type === 'google_sheets' ? 'column' : 'key')} value={r.key} onChange={(e) => set({ key: e.target.value })} /><DataField ctx={ctx} bare label={t('value')} value={r.value} onChange={(v) => set({ value: v })} /></>}
        </Rows>
      </Box>
    );
    case 'params': return <Box label={label} error={error} hint={hint}><Rows list={list<string>().map((v) => ({ v }))} onChange={(l) => onChange(l.map((x) => x.v))} add={t('addRow')} blank={() => ({ v: '' })} max={20}>{(r, set, i) => <DataField ctx={ctx} bare label={`$${i + 1}`} value={r.v} onChange={(v) => set({ v })} />}</Rows></Box>;
    case 'rules': return (
      <Box label={label} error={error}>
        <Rows list={list<Rule>()} onChange={onChange} add={t('addRule')} blank={() => ({ left: node.type === 'filter' ? '{{item}}' : '', op: 'equals' as Operator, right: '' })} max={10}>
          {(r, set) => (
            <>
              <DataField ctx={ctx} bare label={t('ruleLeft')} value={r.left} onChange={(v) => set({ left: v })} />
              <select aria-label={t('ruleOp')} className={controlStyles} value={r.op} onChange={(e) => set({ op: e.target.value as Operator })}>{OPERATORS.map((o) => <option key={o} value={o}>{t(`ops.${o}`)}</option>)}</select>
              {r.op !== 'empty' && r.op !== 'not_empty' && <DataField ctx={ctx} bare label={t('ruleRight')} value={r.right} onChange={(v) => set({ right: v })} />}
            </>
          )}
        </Rows>
      </Box>
    );
    case 'categories': return (
      <Box label={label} error={error} hint={hint}>
        <Rows list={list<{ id: string; name: string; description: string }>()} onChange={onChange} add={t('addCategory')} blank={() => ({ id: fresh('cat', list()), name: '', description: '' })} max={10}>
          {(r, set) => <><Field label={t('name')} value={r.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} /><Field label={t('optional', { x: t('whenFits') })} value={r.description} maxLength={300} onChange={(e) => set({ description: e.target.value })} /></>}
        </Rows>
      </Box>
    );
    case 'cases': return <Box label={label} error={error}><Rows list={list<{ id: string; value: string }>()} onChange={onChange} add={t('addCase')} blank={() => ({ id: fresh('case', list()), value: '' })} max={10}>{(r, set) => <Field label={t('caseIs')} value={r.value} maxLength={200} onChange={(e) => set({ value: e.target.value })} />}</Rows></Box>;
    case 'extract': return (
      <Box label={label} error={error}>
        <Rows list={list<{ key: string; description: string; type: string }>()} onChange={onChange} add={t('addValue')} blank={() => ({ key: `value_${list().length + 1}`, description: '', type: 'text' })} max={20}>
          {(r, set, i) => (
            <>
              <Field label={t('whatToFind')} placeholder={t('whatToFindExample')} value={r.description} maxLength={300} onChange={(e) => set({ description: e.target.value })} />
              <div className="grid grid-cols-2 gap-2"><Field label={t('nameInData')} value={r.key} onChange={(e) => set({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} onBlur={() => { if (!/^[a-z]/.test(r.key)) set({ key: slug(r.key, i) }); }} />
                <SelectField label={t('kind')} value={r.type} onChange={(e) => set({ type: e.target.value })}>{(['text', 'number', 'date', 'yesno'] as const).map((x) => <option key={x} value={x}>{t(`valueTypes.${x}`)}</option>)}</SelectField></div>
            </>
          )}
        </Rows>
      </Box>
    );
    case 'fields': return <FormFields label={label} error={error} hint={hint} list={list<WorkflowField>()} onChange={onChange} />;
    case 'address': return <Address ctx={ctx} label={label} />;
    case 'connection': return <Connection type={node.type} label={label} hint={hint} optional={!!STEP_CONNECTION[node.type]?.optional} value={String(value ?? '')} onChange={onChange} error={note} />;
    case 'agent': return <Agent label={label} hint={hint} value={String(value ?? '')} onChange={onChange} error={note} />;
    case 'model': return <Model label={label} value={String(value ?? '')} onChange={onChange} error={note} />;
    case 'waNumber': return <Number_ label={name} optional={!!spec.optional} value={String(value ?? '')} onChange={onChange} error={note} />;
    case 'waTemplate': return <Template label={label} numberId={String(node.config.numberId ?? '')} value={String(value ?? '')} onChange={(v) => setConfig({ templateId: v, params: [] })} error={note} />;
    case 'waParams': return <TemplateBlanks ctx={ctx} list={list<string>()} onChange={onChange} error={note} />;
    case 'chat': return <Chat ctx={ctx} label={label} value={String(value ?? '')} onChange={onChange} error={error} />;
    case 'n8nWorkflow': return <N8n label={label} connectionId={String(node.config.connectionId ?? '')} value={String(value ?? '')} onChange={(path, workflowName) => setConfig({ path, workflowName })} error={note} />;
  }
}
const fresh = (base: string, list: unknown[]) => { for (let i = 1; ; i++) if (!(list as { id: string }[]).some((x) => x.id === `${base}_${i}`)) return `${base}_${i}`; };

function Choice({ spec, label, hint, value, onChange }: { spec: FieldSpec; label: string; hint?: string; value: string; onChange: (v: string) => void }) {
  const t = useTranslations('wf');
  const language = useLanguageName();
  const text = (o: string) => (!spec.names ? o : spec.names === 'intl' ? language(o) : t(`${spec.names}.${o}` as 'lengths.short'));
  return <SelectField label={label} hint={hint} value={value} onChange={(e) => onChange(e.target.value)}>{spec.options!.map((o) => <option key={o} value={o}>{text(o)}</option>)}</SelectField>;
}
function Timezone({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const zones = [...new Set(['Asia/Colombo', ...Intl.supportedValuesOf('timeZone'), ...(value ? [value] : [])])];
  return <SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)}>{zones.map((z) => <option key={z}>{z}</option>)}</SelectField>;
}

function FormFields({ label, error, hint, list, onChange }: { label: string; error?: string; hint?: string; list: WorkflowField[]; onChange: (l: WorkflowField[]) => void }) {
  const t = useTranslations('wf');
  const unique = (key: string, i: number) => { let k = key; for (let n = 2; list.some((f, x) => x !== i && f.key === k); n++) k = `${key}_${n}`; return k; };
  return (
    <Box label={label} error={error} hint={hint}>
      <Rows list={list} onChange={onChange} add={t('addQuestion')} blank={(): WorkflowField => ({ key: unique(`field_${list.length + 1}`, -1), label: '', type: 'text', required: false, options: [] })} max={20}>
        {(f, set, i) => (
          <>
            {/* The name in the data follows the question while it is being written, and then stays, because later steps use it. */}
            <Field label={t('question')} value={f.label} maxLength={100} onChange={(e) => set({ label: e.target.value, ...((!f.label || /^field_\d+$/.test(f.key) || f.key === unique(slug(f.label, i), i)) && { key: unique(slug(e.target.value, i), i) }) })} />
            <SelectField label={t('kind')} value={f.type} onChange={(e) => set({ type: e.target.value as WorkflowField['type'] })}>{FIELD_TYPES.map((x) => <option key={x} value={x}>{t(`fieldTypes.${x}`)}</option>)}</SelectField>
            {f.type === 'choice' && <DataLines label={t('choices')} value={f.options} onChange={(options) => set({ options })} />}
            <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-fill" checked={f.required} onChange={(e) => set({ required: e.target.checked })} />{t('required')}</label>
          </>
        )}
      </Rows>
    </Box>
  );
}
function DataLines({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const id = useId();
  return <div className="space-y-1.5"><label htmlFor={id} className="block text-sm font-medium">{label}</label><textarea id={id} rows={3} className={controlStyles} defaultValue={value.join('\n')} onChange={(e) => onChange([...new Set(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))].slice(0, 30))} /></div>;
}

function Address({ ctx, label }: { ctx: PanelContext; label: string }) {
  const t = useTranslations('wf');
  const toast = useToast();
  if (!ctx.publicUrl) return null;
  return (
    <Box label={label} hint={t(ctx.node.type === 'form' ? 'formAddressHint' : 'hookAddressHint')}>
      <p className="select-all break-all rounded-xl bg-raised p-3 text-sm">{ctx.publicUrl}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(ctx.publicUrl!).then(() => toast(t('copied')))}><Copy />{t('copy')}</Button>
        <Button size="sm" variant="ghost" onClick={ctx.onNewAddress}><RefreshCw />{t('newAddress')}</Button>
      </div>
    </Box>
  );
}

function Connection({ type, label, hint, optional, value, onChange, error }: { type: NodeType; label: string; hint?: string; optional: boolean; value: string; onChange: (v: string) => void; error: ReactNode }) {
  const t = useTranslations('wf');
  const { data } = useConnections();
  const kinds = STEP_CONNECTION[type]!.kinds, service = STEP_GOOGLE[type], usable = data?.connections.filter((c) => kinds.includes(c.kind) && (c.kind !== 'GOOGLE' || !service || c.services.includes(service))) ?? [];
  return (
    <div className="space-y-2">
      {(usable.length > 0 || optional) && (
        <SelectField label={label} hint={type === 'email' && !value ? t('colleaguesOnly') : hint} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{optional ? t(type === 'email' ? 'viaOmniAI' : 'noKey') : t('choose')}</option>
          {usable.map((c) => <option key={c.id} value={c.id}>{c.account ? `${c.name} (${c.account})` : c.name}</option>)}
        </SelectField>
      )}
      {data && !usable.length && <div className="rounded-2xl bg-raised p-3 text-sm"><p>{t(optional ? 'connectMore' : 'connectFirst', { x: kinds.map((c) => t(`connections.${c}`)).join(' / ') })}</p><Button asChild size="sm" variant="secondary" className="mt-2 bg-line"><Link href="/integrations" target="_blank">{t('openIntegrations')}</Link></Button></div>}
      {error}
    </div>
  );
}
function Agent({ label, hint, value, onChange, error }: { label: string; hint?: string; value: string; onChange: (v: string) => void; error: ReactNode }) {
  const t = useTranslations('wf');
  const { data } = useOrgQuery<AgentItem[]>('/agents');
  const shared = data?.filter((a) => a.visibility === 'WORKSPACE') ?? [];
  if (data && !shared.length) return <div className="rounded-2xl bg-raised p-3 text-sm"><p>{t('noSharedAgent')}</p><Button asChild size="sm" variant="secondary" className="mt-2 bg-line"><Link href="/agents" target="_blank">{t('openAgents')}</Link></Button></div>;
  return <div className="space-y-2"><SelectField label={label} hint={hint} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{t('choose')}</option>{shared.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</SelectField>{error}</div>;
}
function Model({ label, value, onChange, error }: { label: string; value: string; onChange: (v: string) => void; error: ReactNode }) {
  const t = useTranslations('wf');
  const { data } = useOrgQuery<ChatModel[]>('/ai/models');
  return <div className="space-y-2"><SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{t('standardModel')}</option>{data?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</SelectField>{error}</div>;
}
function Number_({ label, optional, value, onChange, error }: { label: string; optional: boolean; value: string; onChange: (v: string) => void; error: ReactNode }) {
  const t = useTranslations('wf');
  const { data } = useNumbers();
  if (data && !data.length) return <div className="rounded-2xl bg-raised p-3 text-sm"><p>{t('noWhatsapp')}</p><Button asChild size="sm" variant="secondary" className="mt-2 bg-line"><Link href="/whatsapp/setup" target="_blank">{t('openWhatsapp')}</Link></Button></div>;
  return <div className="space-y-2"><SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{t(optional ? 'anyNumber' : 'choose')}</option>{data?.map((n) => <option key={n.id} value={n.id}>{n.name} ({n.displayNumber})</option>)}</SelectField>{error}</div>;
}
function Template({ label, numberId, value, onChange, error }: { label: string; numberId: string; value: string; onChange: (v: string) => void; error: ReactNode }) {
  const t = useTranslations('wf');
  const { data: numbers } = useNumbers(), { data } = useTemplates();
  const usable = data?.filter((x) => x.sendable && x.connectionId === numbers?.find((n) => n.id === numberId)?.connectionId) ?? [];
  return <div className="space-y-2"><SelectField label={label} hint={data && numberId && !usable.length ? t('noTemplate') : undefined} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{t('choose')}</option>{usable.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.language})</option>)}</SelectField>{error}</div>;
}
function TemplateBlanks({ ctx, list, onChange, error }: { ctx: PanelContext; list: string[]; onChange: (v: string[]) => void; error: ReactNode }) {
  const t = useTranslations('wf');
  const { data } = useTemplates();
  const template = data?.find((x) => x.id === ctx.node.config.templateId);
  if (!template) return null;
  return (
    <div className="space-y-3"><p className="whitespace-pre-wrap rounded-2xl bg-raised p-3 text-sm [overflow-wrap:anywhere]">{template.body}</p>
      {Array.from({ length: template.blanks }, (_, i) => <DataField key={i} ctx={ctx} label={t('blankN', { n: i + 1 })} value={list[i] ?? ''} onChange={(v) => onChange(Array.from({ length: template.blanks }, (_x, j) => (j === i ? v : (list[j] ?? ''))))} />)}{error}</div>
  );
}
function Chat({ ctx, label, value, onChange, error }: { ctx: PanelContext; label: string; value: string; onChange: (v: string) => void; error?: string }) {
  const t = useTranslations('wf');
  const id = String(ctx.node.config.connectionId ?? '');
  const { data, error: failed, refetch, isFetching } = useOrgQuery<TelegramChat[]>(`/integrations/${id}/telegram-chats`, { enabled: !!id, retry: false });
  return (
    <div className="space-y-2">
      {!!data?.length && <SelectField label={label} value={data.some((c) => c.id === value) ? value : ''} onChange={(e) => onChange(e.target.value)}><option value="">{t('choose')}</option>{data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>}
      <DataField ctx={ctx} label={t('chatId')} value={value} onChange={onChange} error={error} hint={t('chatHint')} />
      {failed && <ErrorNote error={failed} />}
      {id && <Button size="sm" variant="secondary" busy={isFetching} onClick={() => void refetch()}><RefreshCw />{t('findChats')}</Button>}
    </div>
  );
}
function N8n({ label, connectionId, value, onChange, error }: { label: string; connectionId: string; value: string; onChange: (path: string, name: string) => void; error: ReactNode }) {
  const t = useTranslations('wf');
  const { can } = useWorkspace();
  const { data, error: failed } = useOrgQuery<N8nWorkflow[]>(`/integrations/${connectionId}/n8n-workflows`, { enabled: !!connectionId && can('integrations.manage'), retry: false });
  if (!connectionId) return null;
  return <div className="space-y-2">{failed ? <ErrorNote error={failed} /> : <SelectField label={label} hint={data?.length === 0 ? t('n8nNone') : undefined} value={value} onChange={(e) => onChange(e.target.value, data?.find((w) => w.path === e.target.value)?.name ?? '')}><option value="">{t('choose')}</option>{data?.map((w) => <option key={w.path} value={w.path}>{w.name} ({w.path})</option>)}{value && !data?.some((w) => w.path === value) && <option value={value}>{value}</option>}</SelectField>}{error}</div>;
}
