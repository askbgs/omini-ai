import { redirect } from 'next/navigation';
import { Closed, RegisterForm } from '@/features/auth/forms';
import { getMe, registrationOpen } from '@/lib/server';
import { safeNext } from '@/lib/utils';

export default async function Page({ searchParams }: PageProps<'/register'>) {
  const { next: rawNext, email } = await searchParams;
  const next = safeNext(rawNext);
  if (await getMe()) redirect(next as never);
  // Whoever comes from an invitation brings an address, and the API looks whether it is really invited.
  if (typeof email !== 'string' && !(await registrationOpen())) return <Closed next={next} />;
  return <RegisterForm next={next} email={typeof email === 'string' ? email : ''} />;
}
