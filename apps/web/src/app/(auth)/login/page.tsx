import { redirect } from 'next/navigation';
import { LoginForm } from '@/features/auth/forms';
import { getMe, platform } from '@/lib/server';
import { safeNext } from '@/lib/utils';

export default async function Page({ searchParams }: PageProps<'/login'>) {
  const { next: wanted, deleted, problem } = await searchParams, next = safeNext(wanted);
  if (await getMe()) redirect(next as never);
  return <LoginForm next={next} deleted={deleted === '1'} google={(await platform())?.google} problem={typeof problem === 'string' ? problem : undefined} />;
}
