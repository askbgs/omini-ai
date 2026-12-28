import { PublicForm } from '@/features/workflows/public-form';

export default async function FormPage({ params }: PageProps<'/f/[token]'>) {
  return <PublicForm token={(await params).token} />;
}
