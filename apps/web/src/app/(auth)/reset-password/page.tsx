import { ResetForm } from '@/features/auth/forms';

export default async function Page({ searchParams }: PageProps<'/reset-password'>) {
  return <ResetForm token={String((await searchParams).token ?? '')} />;
}
