import { VerifyEmail } from '@/features/auth/forms';

export default async function Page({ searchParams }: PageProps<'/verify-email'>) {
  return <VerifyEmail token={String((await searchParams).token ?? '')} />;
}
