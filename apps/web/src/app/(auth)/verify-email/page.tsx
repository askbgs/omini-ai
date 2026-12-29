import { redirect } from 'next/navigation';
import { VerifyEmail } from '@/features/auth/forms';
import { getMe } from '@/lib/server';
import { safeNext } from '@/lib/utils';

export default async function Page({ searchParams }: PageProps<'/verify-email'>) {
  const next = safeNext((await searchParams).next), me = await getMe();
  if (!me) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (!me.mustConfirmEmail) redirect(next as never);
  return <VerifyEmail email={me.user.email} next={next} staff={me.user.platformRole === 'ADMIN'} />;
}
