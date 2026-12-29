'use client';
import { PERMISSIONS, roleSchema, withNeeds, type Permission, type RoleItem, type RoleList } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Card, Dialog, ErrorNote, Field, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useDraft } from '@/lib/use-draft';
import { cn } from '@/lib/utils';

const ALWAYS: Permission[] = ['org.read', 'members.read'];
const GROUPS: [string, Permission[]][] = [
  ['ai', ['chat.use', 'media.use', 'assistant.use']], ['agents', ['agents.use', 'agents.manage', 'knowledge.use', 'knowledge.manage']], ['automate', ['whatsapp.use', 'whatsapp.manage', 'workflows.use', 'workflows.manage', 'integrations.manage']],
  ['workspace', ['members.invite', 'members.manage', 'org.update', 'audit.read', 'billing.read', 'billing.manage']],
];
const key = (p: Permission) => p.replace('.', '_') as 'chat_use';
/** The name of a role, whether built in or made here. */
export function useRoleName() { const t = useTranslations('roles'); return (r: { role: string; roleName: string | null }) => r.roleName ?? t(r.role as 'OWNER'); }

export function Roles() {
  const t = useTranslations('ownRoles');
  const name = useRoleName();
  const { can } = useWorkspace();
  const [editing, setEditing] = useState<RoleItem | 'new' | null>(null);
  const { data, error, refetch } = useOrgQuery<RoleList>('/organizations/current/roles');
  const manage = can('members.manage');
  return (
    <Card title={t('title')} action={manage && data?.allowed && <Button size="sm" variant="secondary" onClick={() => setEditing('new')}><Plus />{t('add')}</Button>}>
      <p className="-mt-1 mb-4 max-w-prose text-sm text-muted">{t('body')}</p>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-40" />}
      {data && !data.allowed && manage && <p className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-raised p-4 text-sm">{t('notInPlan')}{can('billing.manage') && <Button asChild size="sm"><Link href="/billing/plans">{t('seePlans')}</Link></Button>}</p>}
      <ul className="divide-y">
        {data?.roles.map((r) => (
          <li key={r.id} className="py-3.5 text-sm">
            <details>
              <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1"><span className="min-w-0 flex-1 text-base font-semibold [overflow-wrap:anywhere]">{name({ role: r.id, roleName: r.name })}</span><span className="text-muted">{t('people', { count: r.members })}</span></summary>
              <Rights has={r.permissions} />
              {!r.builtIn && manage && r.canGive && data.allowed && <Button size="sm" variant="secondary" className="mt-3" onClick={() => setEditing(r)}>{t('edit')}</Button>}
            </details>
          </li>
        ))}
      </ul>
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} title={t(editing === 'new' ? 'add' : 'edit')}>{editing && <RoleForm role={editing === 'new' ? null : editing} done={() => setEditing(null)} />}</Dialog>
    </Card>
  );
}
function Rights({ has }: { has: Permission[] }) {
  const t = useTranslations('ownRoles');
  return <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">{PERMISSIONS.filter((p) => !ALWAYS.includes(p)).map((p) => { const yes = has.includes(p); return <li key={p} className={cn('flex gap-2', !yes && 'text-muted')}>{yes ? <Check aria-label={t('yes')} className="mt-0.5 size-4 shrink-0 text-accent" /> : <Minus aria-label={t('no')} className="mt-0.5 size-4 shrink-0" />}{t(`rights.${key(p)}`)}</li>; })}</ul>;
}

function RoleForm({ role: r, done }: { role: RoleItem | null; done: () => void }) {
  const t = useTranslations('ownRoles');
  const common = useTranslations('common');
  const { org } = useWorkspace();
  const toast = useToast();
  const client = useQueryClient();
  const after = async () => { toast(common('saved')); await client.invalidateQueries({ queryKey: ['org', org.id] }); done(); };
  const f = useDraft({ start: { name: r?.name ?? '', permissions: r?.permissions ?? (['chat.use'] as Permission[]) }, convert: (d) => d, schema: roleSchema, submit: async (body) => { await api<{ id: string }>(`/organizations/current/roles${r ? `/${r.id}` : ''}`, { method: r ? 'PUT' : 'POST', org: org.id, body }); }, onSuccess: after });
  const remove = useMutation({ mutationFn: () => api(`/organizations/current/roles/${r!.id}`, { method: 'DELETE', org: org.id }), onSuccess: after });
  const chosen = f.draft.permissions, all = withNeeds(chosen);
  return (
    <form method="post" onSubmit={f.submit} noValidate className="space-y-5">
      <Field label={t('name')} placeholder={t('nameHint')} maxLength={40} {...f.field('name')} />
      {GROUPS.map(([g, list]) => (
        <fieldset key={g}><legend className="mb-1 text-sm font-semibold">{t(`groups.${g}` as 'groups.ai')}</legend>
          {list.map((p) => {
            // A right that another one needs is ticked with it. What I may not do myself, I cannot give.
            const needed = !chosen.includes(p) && all.includes(p), mine = org.permissions.includes(p);
            return <label key={p} className={cn('-mx-2 flex items-center gap-3 rounded-xl px-2 py-1.5 text-sm', mine ? 'cursor-pointer hover:bg-raised' : 'opacity-50')}><input type="checkbox" className="size-4 accent-fill" disabled={!mine || needed} checked={all.includes(p)} onChange={(e) => f.set({ permissions: e.target.checked ? [...chosen, p] : chosen.filter((x) => x !== p) })} />{t(`rights.${key(p)}`)}</label>;
          })}
        </fieldset>
      ))}
      {!!r?.members && <p className="text-sm text-muted">{t('atOnce', { count: r.members })}</p>}
      {(f.mutation.error ?? remove.error) && <ErrorNote error={f.mutation.error ?? remove.error} />}
      <div className="flex gap-2"><Button type="submit" busy={f.mutation.isPending}>{common('save')}</Button>{r && <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}>{t('remove')}</Button>}</div>
    </form>
  );
}
