'use client';
import { handlesOf, isTrigger, type NodeType, type WorkflowDefinition, type WorkflowDetail, type WorkflowEdge, type WorkflowIssue, type WorkflowNode } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Background, Controls, ReactFlow, ReactFlowProvider, useReactFlow, type Connection, type Edge, type OnNodesChange } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowLeft, CloudOff, Download, Ellipsis, History, Pencil, Play, Plus, Power, Settings2, Trash2, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DropdownMenu } from 'radix-ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, ConfirmDialog, Dialog, ErrorNote, Field, Skeleton, useErrorText } from '@/components/ui';
import { menuBox, MenuItem } from '@/components/ui/menu';
import { useToast } from '@/components/ui/toast';
import { useDropFrom, useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { issuesOf, useIssueText, useReload, useRun, useWorkflow } from './data';
import { forExport, freeHandle, newId, starterConfig } from './meta';
import { CanvasContext, StepNode, type FlowNode } from './node';
import { DRAG_TYPE, Palette } from './palette';
import { StepPanel } from './panel';
import { StartDialog } from './start-dialog';
import { RunBadge, StepsView } from './steps-view';

const nodeTypes = { step: StepNode };
type Save = 'saved' | 'saving' | 'failed' | 'changed';
interface Place { source?: string; handle?: string; at?: { x: number; y: number } }

export function Editor({ id }: { id: string }) {
  const { data, error, refetch } = useWorkflow(id);
  if (error) return <div className="p-6"><ErrorNote error={error} onRetry={() => void refetch()} /></div>;
  if (!data) return <div className="p-6"><Skeleton className="h-full min-h-96 rounded-3xl" /></div>;
  return <ReactFlowProvider><Canvas key={data.id} workflow={data} /></ReactFlowProvider>;
}

function Canvas({ workflow }: { workflow: WorkflowDetail }) {
  const t = useTranslations('wf');
  const common = useTranslations('common');
  const errorText = useErrorText(), issueText = useIssueText(), format = useFormat(), toast = useToast(), router = useRouter(), reload = useReload(), client = useQueryClient();
  const { org } = useWorkspace();
  const flow = useReactFlow(), drop = useDropFrom();
  const editable = workflow.canManage;
  const [definition, setDefinition] = useState<WorkflowDefinition>(workflow.definition);
  const [sizes, setSizes] = useState<Record<string, FlowNode['measured']>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [meta, setMeta] = useState({ name: workflow.name, version: workflow.version, isActive: workflow.isActive, changed: workflow.changed, publicToken: workflow.publicToken });
  const [issues, setIssues] = useState<WorkflowIssue[]>([]);
  const [adding, setAdding] = useState<Place | null>(null);
  const [dialog, setDialog] = useState<'test' | 'run' | 'rename' | 'remove' | 'limits' | 'address' | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const { data: run } = useRun(runId);

  // --- Saving: a moment after the last change, one request at a time ---
  const [save, setSave] = useState<Save>('saved');
  const latest = useRef(definition), revision = useRef(workflow.revision), dirty = useRef(false), sending = useRef<Promise<boolean> | null>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined), past = useRef<WorkflowDefinition[]>([]), [undoable, setUndoable] = useState(0);
  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    if (sending.current) await sending.current;
    if (!dirty.current) return true;
    dirty.current = false;
    setSave('saving');
    sending.current = api<{ revision: number }>(`/workflows/${workflow.id}`, { method: 'PATCH', org: org.id, body: { definition: latest.current, revision: revision.current } })
      .then((r) => { revision.current = r.revision; setSave('saved'); setMeta((m) => ({ ...m, changed: true })); return true; })
      .catch((e: unknown) => { dirty.current = true; setSave(e instanceof ApiError && e.code === 'WF_CHANGED' ? 'changed' : 'failed'); return false; })
      .finally(() => { sending.current = null; });
    return sending.current;
  }, [org.id, workflow.id]);
  const change = useCallback((next: (d: WorkflowDefinition) => WorkflowDefinition, step = true) => {
    const before = latest.current, after = next(before);
    if (after === before) return;
    if (step) { past.current = [...past.current.slice(-49), before]; setUndoable(past.current.length); }
    latest.current = after; dirty.current = true;
    setDefinition(after);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 900);
  }, [flush]);
  const undo = useCallback(() => { const last = past.current.pop(); if (!last) return; setUndoable(past.current.length); setSelected((s) => (last.nodes.some((n) => n.id === s) ? s : null)); change(() => last, false); }, [change]);
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => { if (dirty.current || sending.current) { void flush(); e.preventDefault(); } };
    addEventListener('beforeunload', leave);
    return () => { removeEventListener('beforeunload', leave); void flush().then(() => client.invalidateQueries({ queryKey: ['org', org.id], predicate: (q) => String(q.queryKey[2]).startsWith('/workflows') })); };
  }, [flush, client, org.id]);

  // --- Changing ---
  const node = definition.nodes.find((n) => n.id === selected) ?? null;
  const edited = (nid: string) => setIssues((all) => all.filter((i) => i.nodeId !== nid && i.nodeId !== null));
  // Typing is one step back, not one for each letter.
  const typing = useRef({ id: '', at: 0 });
  const patch = (nid: string, p: Partial<WorkflowNode>) => {
    const now = Date.now(), fresh = typing.current.id !== nid || now - typing.current.at > 1500;
    typing.current = { id: nid, at: now };
    edited(nid);
    change((d) => {
      const nodes = d.nodes.map((n) => (n.id === nid ? { ...n, ...p } : n)), n = nodes.find((x) => x.id === nid)!, ways = handlesOf(n.type, n.config);
      return { ...d, nodes, edges: d.edges.filter((e) => e.source !== nid || ways.includes(e.handle)) };
    }, fresh);
  };
  const add = (type: NodeType, { source, handle, at }: Place) => {
    const nid = newId(type, latest.current.nodes.map((n) => n.id));
    change((d) => {
      const nodes = isTrigger(type) ? d.nodes.filter((n) => !isTrigger(n.type)) : d.nodes, old = isTrigger(type) ? d.nodes.find((n) => isTrigger(n.type)) : undefined;
      const from = source ? nodes.find((n) => n.id === source) : at || isTrigger(type) ? undefined : (nodes.find((n) => n.id === selected && freeHandle(d, n)) ?? [...nodes].reverse().find((n) => freeHandle(d, n)));
      const way = handle ?? (from && freeHandle(d, from));
      let position = at ?? old?.position ?? (from ? { x: from.position.x + 340, y: from.position.y + Math.max(0, handlesOf(from.type, from.config).indexOf(way ?? '')) * 150 } : { x: 0, y: 0 });
      while (nodes.some((n) => Math.abs(n.position.x - position.x) < 250 && Math.abs(n.position.y - position.y) < 100)) position = { x: position.x, y: position.y + 130 };
      const made: WorkflowNode = { id: nid, type, name: '', position, config: starterConfig(type), onError: 'stop', retries: 0 };
      const edges = old ? d.edges.map((e) => (e.source === old.id ? { ...e, id: `${nid}-out-${e.target}`, source: nid } : e)) : from && way ? [...d.edges, lineOf(from.id, way, nid)] : d.edges;
      return { ...d, nodes: old ? [made, ...nodes] : [...nodes, made], edges };
    });
    setIssues((all) => all.filter((i) => i.nodeId !== null));
    setAdding(null); setLine(null); setSelected(nid);
  };
  const remove = useCallback((nid: string) => {
    change((d) => {
      const into = d.edges.filter((e) => e.target === nid), out = d.edges.filter((e) => e.source === nid), gone = d.nodes.find((n) => n.id === nid);
      // A step taken out of a simple chain leaves the chain whole.
      const bridge = into.length === 1 && out.length === 1 && gone && handlesOf(gone.type, gone.config).length === 1 ? [lineOf(into[0]!.source, into[0]!.handle, out[0]!.target)] : [];
      return { ...d, nodes: d.nodes.filter((n) => n.id !== nid), edges: [...d.edges.filter((e) => e.source !== nid && e.target !== nid), ...bridge] };
    });
    setSelected(null);
  }, [change]);
  const copy = (n: WorkflowNode) => { const nid = newId(n.type, latest.current.nodes.map((x) => x.id)); change((d) => ({ ...d, nodes: [...d.nodes, { ...structuredClone(n), id: nid, position: { x: n.position.x + 40, y: n.position.y + 160 } }] })); setSelected(nid); };
  const connect = (c: Connection) => { if (!c.source || !c.target || c.source === c.target || isTrigger(latest.current.nodes.find((n) => n.id === c.target)!.type)) return; const made = lineOf(c.source, c.sourceHandle ?? 'out', c.target); change((d) => (d.edges.some((e) => e.id === made.id) ? d : { ...d, edges: [...d.edges, made] })); };
  const cutLine = useCallback((eid: string) => { change((d) => ({ ...d, edges: d.edges.filter((e) => e.id !== eid) })); setLine(null); }, [change]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (!editable || el.closest('input, textarea, select, [role="dialog"], [role="menu"], [role="alertdialog"]')) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
      if (e.key === 'Delete' || e.key === 'Backspace') { if (line) cutLine(line); else if (selected) remove(selected); }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [editable, undo, line, selected, cutLine, remove]);

  // --- The picture ---
  const nodes = useMemo<FlowNode[]>(() => definition.nodes.map((n) => ({ id: n.id, type: 'step', position: n.position, data: { node: n }, selected: n.id === selected, measured: sizes[n.id], ariaLabel: n.name || t(`types.${n.type}`) })), [definition.nodes, selected, sizes, t]);
  const edges = useMemo<Edge[]>(() => definition.edges.map((e) => ({ id: e.id, source: e.source, sourceHandle: e.handle, target: e.target, selected: e.id === line, className: cn('wf-line', run?.steps.some((s) => s.nodeId === e.target) && 'wf-line-used') })), [definition.edges, line, run]);
  const onNodesChange: OnNodesChange<FlowNode> = (changes) => {
    const next = changes.applyTo(nodes);
    if (next.some((n) => n.measured !== sizes[n.id])) setSizes(Object.fromEntries(next.map((n) => [n.id, n.measured])));
    if (!editable) return;
    const at = new Map(next.map((n) => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]));
    if (latest.current.nodes.some((n) => { const p = at.get(n.id); return p && (p.x !== n.position.x || p.y !== n.position.y); })) change((d) => ({ ...d, nodes: d.nodes.map((n) => ({ ...n, position: at.get(n.id) ?? n.position })) }), false);
  };
  const info = useMemo(() => ({
    status: new Map((run?.steps ?? []).map((s) => [s.nodeId, s.status])), problems: new Set(issues.map((i) => i.nodeId).filter((x): x is string => !!x)), taken: new Set(definition.edges.map((e) => `${e.source}:${e.handle}`)), onAdd: editable ? (source: string, handle: string) => setAdding({ source, handle }) : null,
  }), [run, issues, definition.edges, editable]);

  // The whole workflow comes into view once its boxes have a size, and again beside the list of a test run.
  const area = useRef<HTMLDivElement>(null);
  const ready = definition.nodes.length > 0 && definition.nodes.every((n) => sizes[n.id]?.width), shownRun = runId && !selected ? runId : null;
  const fitted = useRef(false);
  useEffect(() => { if (!ready || (fitted.current && !shownRun)) return; fitted.current = true; const wait = setTimeout(() => void flow.fitView({ maxZoom: 1, padding: '8%', duration: shownRun ? 250 : 0 }), 80); return () => clearTimeout(wait); }, [ready, shownRun, flow]);
  // A box that its own settings would cover moves into view, only as far as it has to, so that its neighbours stay where they were.
  useEffect(() => {
    if (!selected) return;
    const wait = setTimeout(() => {
      const n = latest.current.nodes.find((x) => x.id === selected), box = area.current?.getBoundingClientRect();
      if (!n || !box) return;
      const phone = innerWidth < 1024, zoom = flow.getZoom(), from = flow.flowToScreenPosition(n.position), bottom = phone ? box.top + box.height * 0.28 : box.bottom;
      const move = (start: number, size: number, low: number, high: number) => (start < low ? low + 24 - start : start + size > high ? Math.max(high - 24 - size, low + 24) - start : 0);
      const x = move(from.x, 240 * zoom, box.left, box.right), y = move(from.y, 60 * zoom, box.top, bottom), now = flow.getViewport();
      if (x || y) void flow.setViewport({ x: now.x + x, y: now.y + y, zoom }, { duration: 250 });
    }, 80);
    return () => clearTimeout(wait);
  }, [selected, flow]);

  // --- Doing ---
  const failed = (e: unknown) => { const found = issuesOf(e); setIssues(found); const first = found.find((i) => i.nodeId); if (first?.nodeId) { setRunId(null); setSelected(first.nodeId); } if (!found.length) toast(errorText(e), true); };
  const publish = useMutation({
    mutationFn: async () => { if (!(await flush())) throw new ApiError('NETWORK'); return api<{ version: number }>(`/workflows/${workflow.id}/publish`, { method: 'POST', org: org.id }); },
    onSuccess: ({ version }) => { setIssues([]); setMeta((m) => ({ ...m, version, isActive: true, changed: false })); toast(t('published')); void reload('/workflows'); }, onError: failed,
  });
  const act = useMutation({
    mutationFn: async (a: { kind: 'active'; active: boolean } | { kind: 'rename'; name: string } | { kind: 'remove' } | { kind: 'address' }) => {
      const path = `/workflows/${workflow.id}`;
      if (a.kind === 'active') { await api(`${path}/active`, { method: 'POST', org: org.id, body: { active: a.active } }); setMeta((m) => ({ ...m, isActive: a.active })); }
      if (a.kind === 'rename') { await api(path, { method: 'PATCH', org: org.id, body: { name: a.name } }); setMeta((m) => ({ ...m, name: a.name })); }
      if (a.kind === 'address') { const { publicToken } = await api<{ publicToken: string }>(`${path}/new-address`, { method: 'POST', org: org.id }); setMeta((m) => ({ ...m, publicToken })); }
      if (a.kind === 'remove') { dirty.current = false; await api(path, { method: 'DELETE', org: org.id }); drop('/workflows', workflow.id); router.replace('/workflows'); }
    },
    onSuccess: async () => { setDialog(null); await reload('/workflows'); }, onError: (e) => toast(errorText(e), true),
  });
  const openTest = async () => { if (await flush()) setDialog('test'); };
  const exportFile = () => { const url = URL.createObjectURL(new Blob([JSON.stringify({ omniai: 1, name: meta.name, definition: forExport(latest.current) }, null, 2)], { type: 'application/json' })), a = Object.assign(document.createElement('a'), { href: url, download: `${meta.name.replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').trim() || 'workflow'}.json` }); a.click(); URL.revokeObjectURL(url); };
  const trigger = definition.nodes.find((n) => isTrigger(n.type)), general = issues.filter((i) => i.nodeId === null);
  const publicUrl = meta.publicToken && typeof window !== 'undefined' ? `${location.origin}${trigger?.type === 'webhook' ? '/api/v1/hooks/' : '/f/'}${meta.publicToken}` : null;
  const showRun = !!runId && !node;

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2 border-b px-3 py-2 sm:px-4">
        <Button asChild variant="ghost" size="icon"><Link href="/workflows" aria-label={t('back')}><ArrowLeft /></Link></Button>
        <div className="min-w-0 flex-1 basis-40"><h1 className="truncate font-semibold">{meta.name}</h1>
          <p role="status" className="flex flex-wrap items-center gap-x-3 text-xs text-muted"><span className={cn('font-semibold', meta.isActive && 'text-good')}>{t(meta.isActive ? 'on' : meta.version ? 'off' : 'draftOnly')}</span>{editable && <span className={cn(save === 'failed' || save === 'changed' ? 'text-bad' : undefined)}>{save === 'saved' && meta.version > 0 && meta.changed ? t('notPublished') : t(`save.${save}`)}</span>}</p></div>
        {editable && <Button variant="ghost" size="icon" aria-label={t('undo')} disabled={!undoable} onClick={undo}><Undo2 /></Button>}
        {editable ? <Button variant="secondary" className="min-h-10 px-3.5" onClick={() => void openTest()}><Play />{t('test')}</Button> : meta.isActive && <Button className="min-h-10 px-3.5" onClick={() => setDialog('run')}><Play />{t('run')}</Button>}
        {editable && <Button className="min-h-10 px-3.5" busy={publish.isPending} disabled={meta.version > 0 && !meta.changed && save === 'saved' && meta.isActive} onClick={() => publish.mutate()}>{t('publish')}</Button>}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild><Button variant="ghost" size="icon" aria-label={t('moreActions')}><Ellipsis /></Button></DropdownMenu.Trigger>
          <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={6} className={menuBox}>
            <MenuItem asChild><Link href={`/workflows/runs?workflow=${workflow.id}`}><History />{t('history')}</Link></MenuItem>
            {editable && meta.isActive && trigger?.type === 'manual' && <MenuItem onSelect={() => setDialog('run')}><Play />{t('runPublished')}</MenuItem>}
            {editable && meta.version > 0 && <MenuItem onSelect={() => act.mutate({ kind: 'active', active: !meta.isActive })}><Power />{t(meta.isActive ? 'switchOff' : 'switchOn')}</MenuItem>}
            {editable && <><MenuItem onSelect={() => setDialog('rename')}><Pencil />{t('rename')}</MenuItem><MenuItem onSelect={() => setDialog('limits')}><Settings2 />{t('limits')}</MenuItem></>}
            <MenuItem onSelect={exportFile}><Download />{t('export')}</MenuItem>
            {editable && <MenuItem className="text-bad" onSelect={() => setDialog('remove')}><Trash2 />{t('delete')}</MenuItem>}
          </DropdownMenu.Content></DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      {(save === 'changed' || save === 'failed') && <div role="alert" className="flex flex-wrap items-center gap-3 border-b bg-bad/10 px-4 py-2 text-sm"><CloudOff className="size-4 text-bad" /><span className="min-w-0 flex-1">{t(save === 'changed' ? 'changedElsewhere' : 'saveFailed')}</span><Button size="sm" variant="secondary" onClick={() => (save === 'changed' ? location.reload() : void flush())}>{save === 'changed' ? t('loadNew') : common('retry')}</Button></div>}
      {issues.length > 0 && <div role="alert" className="border-b bg-bad/10 px-4 py-2 text-sm"><p className="font-semibold">{t('notReady')}</p>
        <ul className="mt-1 flex max-h-24 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">{[...general.map((i) => ({ i, n: null })), ...definition.nodes.flatMap((n) => { const i = issues.find((x) => x.nodeId === n.id); return i ? [{ i, n }] : []; })].map(({ i, n }, k) => <li key={k}>{n ? <button type="button" className="text-left underline underline-offset-4" onClick={() => { setSelected(n.id); void flow.setCenter(n.position.x + 120, n.position.y + 40, { zoom: 1, duration: 250 }); }}>{n.name || t(`types.${n.type}`)}</button> : issueText(i)}</li>)}</ul></div>}

      <div className="relative flex min-h-0 flex-1">
        <CanvasContext value={info}>
          <div ref={area} className="relative min-w-0 flex-1" onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={(e) => { const type = e.dataTransfer.getData(DRAG_TYPE); if (!type) return; e.preventDefault(); const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }); add(type as NodeType, { at: { x: Math.round(p.x - 120), y: Math.round(p.y - 30) } }); }}>
            <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onConnect={connect} onNodeClick={(_, n) => { setSelected(n.id); setLine(null); }} onEdgeClick={(_, e) => { if (editable) { setLine(e.id); setSelected(null); } }} onPaneClick={() => { setSelected(null); setLine(null); }}
              onNodeDragStart={() => { past.current = [...past.current.slice(-49), latest.current]; setUndoable(past.current.length); }} nodesDraggable={editable} nodesConnectable={editable} deleteKeyCode={null} multiSelectionKeyCode={null} selectionKeyCode={null} connectionRadius={36} fitViewOptions={{ maxZoom: 1, padding: '8%' }} minZoom={0.2} maxZoom={1.6} snapToGrid snapGrid={[10, 10]}>
              <Background gap={24} size={1.5} color="var(--line)" />
              <Controls showInteractive={false} fitViewOptions={{ maxZoom: 1, padding: '8%' }} aria-label={t('view')} />
            </ReactFlow>
            {editable && <Button className="absolute left-4 top-4 z-10 shadow-lg shadow-black/30" onClick={() => setAdding({})}><Plus />{t(trigger ? 'addStep' : 'addTrigger')}</Button>}
            {line && <Button size="sm" variant="secondary" className="absolute bottom-4 left-1/2 z-10 -translate-x-1/2 shadow-lg" onClick={() => cutLine(line)}><Trash2 />{t('removeLine')}</Button>}
          </div>
        </CanvasContext>
        {(node || showRun) && (
          <aside className="absolute inset-x-0 bottom-0 z-20 h-[72%] rounded-t-3xl border-t bg-bg shadow-2xl shadow-black/50 lg:static lg:h-auto lg:w-[25rem] lg:shrink-0 lg:rounded-none lg:border-l lg:border-t-0 lg:shadow-none">
            {node ? (
              <fieldset disabled={!editable} className="h-full min-w-0"><StepPanel ctx={{ definition, node, sample: run ?? null, publicUrl, onNewAddress: () => setDialog('address') }} issues={issues.filter((i) => i.nodeId === node.id)} onChange={(p) => patch(node.id, p)} onClose={() => setSelected(null)} onRemove={() => (isTrigger(node.type) ? setAdding({ source: '' }) : remove(node.id))} onCopy={() => copy(node)} /></fieldset>
            ) : (
              <section aria-label={t('testRun')} className="flex h-full min-h-0 flex-col">
                <header className="flex items-center justify-between gap-3 border-b p-4"><div><h2 className="font-semibold">{t('testRun')}</h2>{run && <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted"><RunBadge status={run.status} waitingFor={run.waitingFor} />{run.credits > 0 && t('credits', { n: format.number(run.credits) })}</p>}</div><Button variant="ghost" size="sm" onClick={() => setRunId(null)}>{common('close')}</Button></header>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{run ? <StepsView run={run} /> : <Skeleton className="h-40" />}</div>
              </section>
            )}
          </aside>
        )}
      </div>

      <Dialog open={!!adding} onOpenChange={(o) => { if (!o) setAdding(null); }} title={t(trigger && adding?.source !== '' ? 'addStep' : 'addTrigger')}><Palette trigger={!trigger || adding?.source === ''} onPick={(type) => add(type, adding?.source ? adding : {})} /></Dialog>
      <StartDialog open={dialog === 'test' || dialog === 'run'} onOpenChange={(o) => { if (!o) setDialog(null); }} id={workflow.id} draft={dialog !== 'run'} definition={dialog === 'run' ? (workflow.published ?? definition) : definition} onStarted={(r) => { setDialog(null); setIssues([]); setSelected(null); setRunId(r); void reload('/workflow-runs?'); }} />
      <Dialog open={dialog === 'rename'} onOpenChange={() => setDialog(null)} title={t('rename')}><form method="post" className="space-y-4" onSubmit={(e) => { e.preventDefault(); const name = String(new FormData(e.currentTarget).get('name')).trim(); if (name) act.mutate({ kind: 'rename', name }); }}><Field label={t('name')} name="name" defaultValue={meta.name} maxLength={80} required /><Button type="submit" busy={act.isPending}>{common('save')}</Button></form></Dialog>
      <Dialog open={dialog === 'limits'} onOpenChange={() => setDialog(null)} title={t('limits')}><form method="post" className="space-y-4" onSubmit={(e) => { e.preventDefault(); const n = Math.round(Number(new FormData(e.currentTarget).get('daily'))); if (n >= 1 && n <= 100_000) { change((d) => ({ ...d, settings: { dailyCredits: n } })); setDialog(null); } }}><Field label={t('dailyCredits')} hint={t('dailyHint')} name="daily" type="number" min={1} max={100000} defaultValue={definition.settings.dailyCredits} required /><Button type="submit">{common('save')}</Button></form></Dialog>
      <ConfirmDialog open={dialog === 'remove'} onOpenChange={() => setDialog(null)} busy={act.isPending} onConfirm={() => act.mutate({ kind: 'remove' })} title={t('deleteTitle', { x: meta.name })} body={t('deleteBody')} action={t('delete')} />
      <ConfirmDialog open={dialog === 'address'} onOpenChange={() => setDialog(null)} busy={act.isPending} onConfirm={() => act.mutate({ kind: 'address' })} title={t('newAddress')} body={t('newAddressBody')} action={t('newAddress')} />
    </div>
  );
}

const lineOf = (source: string, handle: string, target: string): WorkflowEdge => ({ id: `${source}-${handle}-${target}`, source, handle, target });
