import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { NoWorkspace } from '@/features/shell/no-workspace';
import { Shell } from '@/features/shell/shell';
import { WorkspaceProvider } from '@/features/shell/workspace';
import { getMe } from '@/lib/server';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const me = await getMe();
  if (!me) redirect('/login');
  const chosen = (await cookies()).get('org')?.value;
  const org = me.organizations.find((o) => o.id === chosen) ?? me.organizations[0];
  if (!org) return <NoWorkspace />;
  return <WorkspaceProvider me={me} org={org}><Shell>{children}</Shell></WorkspaceProvider>;
}
