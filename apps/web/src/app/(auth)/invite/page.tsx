import { Invite } from '@/features/auth/forms';
import { getMe } from '@/lib/server';

export default async function Page({ searchParams }: PageProps<'/invite'>) {
  const me = await getMe();
  return <Invite token={String((await searchParams).token ?? '')} signedInAs={me?.user.email ?? null} />;
}
