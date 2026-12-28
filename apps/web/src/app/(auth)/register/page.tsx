import { redirect } from 'next/navigation';
import { RegisterForm } from '@/features/auth/forms';
import { getMe } from '@/lib/server';
import { safeNext } from '@/lib/utils';

export default async function Page({ searchParams }: PageProps<'/register'>) {
  const { next: rawNext, email } = await searchParams;
  const next = safeNext(rawNext);
  if (await getMe()) redirect(next as never);
  return <RegisterForm next={next} email={typeof email === 'string' ? email : ''} />;
}
