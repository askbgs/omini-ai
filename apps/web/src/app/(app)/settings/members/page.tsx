'use client';
import { inviteSchema, ROLE_KEYS, type InvitationItem, type InviteInput, type MemberItem, type RoleKey } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, ConfirmDialog, controlStyles, ErrorNote, Field, Skeleton, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';

function useReload() {
  const queryClient = useQueryClient();
  const { org } = useWorkspace();
  return () => void queryClient.invalidateQueries({ queryKey: ['org', org.id] });
}

/** Admins cannot hand out ownership. */
const useAssignableRoles = () => {
  const { org } = useWorkspace();
  return ROLE_KEYS.filter((r) => r !== 'OWNER' || org.role === 'OWNER');
};

function InviteCard() {
  const t = useTranslations();
  const { org } = useWorkspace();
  const roles = useAssignableRoles();
  const reload = useReload();
  const toast = useToast();
  const [sent, setSent] = useState<{ email: string; url: string; emailed: boolean } | null>(null);
  const form = useApiForm<InviteInput, { url: string; emailed: boolean }>({
    schema: inviteSchema, defaultValues: { email: '', role: 'MEMBER' },
    submit: (body) => api('/organizations/current/invitations', { method: 'POST', body, org: org.id }),
    onSuccess: (result, { email }) => { setSent({ ...result, email }); form.reset(); reload(); },
  });
  return (
    <Card title={t('settings.invite')}>
      <form onSubmit={form.onSubmit} noValidate className="space-y-4">
        {form.mutation.error && <ErrorNote error={form.mutation.error} />}
        <div className="grid gap-4 sm:grid-cols-[1fr_11rem]">
          <Field label={t('auth.email')} type="email" autoComplete="off" {...form.field('email')} />
          <label className="space-y-1.5 text-sm font-medium"><span className="block">{t('settings.role')}</span>
            <select className={cn(controlStyles, 'font-normal')} {...form.register('role')}>{roles.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}</select>
          </label>
        </div>
        <Button type="submit" busy={form.mutation.isPending}>{t('settings.sendInvite')}</Button>
      </form>
      {sent && (
        <div role="status" className="mt-5 space-y-3 rounded-xl bg-raised p-4 text-sm">
          <p className="[overflow-wrap:anywhere]">{t(sent.emailed ? 'settings.inviteEmailed' : 'settings.inviteLinkOnly', { email: sent.email })}</p>
          <p className="break-all text-muted">{sent.url}</p>
          <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(sent.url).then(() => toast(t('common.copied')))}>{t('common.copy')}</Button>
        </div>
      )}
    </Card>
  );
}

function OpenInvitations() {
  const t = useTranslations();
  const format = useFormat();
  const { org } = useWorkspace();
  const reload = useReload();
  const toast = useToast();
  const errorText = useErrorText();
  const { data } = useOrgQuery<InvitationItem[]>('/organizations/current/invitations');
  const cancel = useMutation({
    mutationFn: (id: string) => api(`/organizations/current/invitations/${id}`, { method: 'DELETE', org: org.id }),
    onSettled: reload, onError: (e) => toast(errorText(e), true),
  });
  if (!data?.length) return null;
  return (
    <Card title={t('settings.openInvitations')}>
      <ul className="-my-3 divide-y">
        {data.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm">
            <div className="min-w-0"><p className="font-medium [overflow-wrap:anywhere]">{i.email}</p><p className="text-muted">{t(`roles.${i.role}`)} · {t('settings.expires', { when: format.ago(i.expiresAt) })}</p></div>
            <Button size="sm" variant="secondary" busy={cancel.isPending && cancel.variables === i.id} onClick={() => cancel.mutate(i.id)}>{t('settings.cancelInvite')}</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function MemberList() {
  const t = useTranslations();
  const { me, org, can } = useWorkspace();
  const roles = useAssignableRoles();
  const reload = useReload();
  const toast = useToast();
  const errorText = useErrorText();
  const { data, error, refetch } = useOrgQuery<MemberItem[]>('/organizations/current/members');
  const [removing, setRemoving] = useState<MemberItem | null>(null);
  const onError = (e: unknown) => toast(errorText(e), true);
  const change = useMutation({
    mutationFn: ({ id, role }: { id: string; role: RoleKey }) => api(`/organizations/current/members/${id}`, { method: 'PATCH', body: { role }, org: org.id }),
    onSuccess: (_, { id }) => { toast(t('common.saved')); if (data?.find((m) => m.id === id)?.userId === me.user.id) location.reload(); },
    onSettled: reload, onError,
  });
  const remove = useMutation({
    mutationFn: (m: MemberItem) => api(`/organizations/current/members/${m.id}`, { method: 'DELETE', org: org.id }),
    onSuccess: (_, m) => { if (m.userId === me.user.id) location.assign('/'); else reload(); },
    onSettled: () => setRemoving(null), onError,
  });
  const leaving = removing?.userId === me.user.id;
  return (
    <Card title={t('settings.members')}>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-16" />}
      <ul className="-my-3 divide-y">
        {data?.map((m) => {
          const self = m.userId === me.user.id;
          const editable = can('members.manage') && roles.includes(m.role);
          return (
            <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
              <div className="min-w-0 flex-1 basis-44"><p className="font-medium [overflow-wrap:anywhere]">{m.name}</p><p className="text-muted [overflow-wrap:anywhere]">{m.email}</p></div>
              {editable ? (
                <select aria-label={t('settings.roleFor', { name: m.name })} className={cn(controlStyles, 'w-40')} value={change.isPending && change.variables.id === m.id ? change.variables.role : m.role}
                  disabled={change.isPending} onChange={(e) => change.mutate({ id: m.id, role: e.target.value as RoleKey })}>
                  {roles.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
                </select>
              ) : <span className="text-muted">{t(`roles.${m.role}`)}</span>}
              {(self || editable) && <Button size="sm" variant="danger" onClick={() => setRemoving(m)}>{t(self ? 'settings.leave' : 'settings.remove')}</Button>}
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} busy={remove.isPending} onConfirm={() => removing && remove.mutate(removing)}
        title={leaving ? t('settings.leaveTitle', { name: org.name }) : t('settings.removeTitle', { name: removing?.name ?? '' })}
        body={t(leaving ? 'settings.leaveBody' : 'settings.removeBody')} action={t(leaving ? 'settings.leave' : 'settings.remove')}
      />
    </Card>
  );
}

export default function MembersPage() {
  const { can } = useWorkspace();
  return <>{can('members.invite') && <InviteCard />}<MemberList />{can('members.invite') && <OpenInvitations />}</>;
}
