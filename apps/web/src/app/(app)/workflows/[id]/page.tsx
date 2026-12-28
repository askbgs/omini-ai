import { Editor } from '@/features/workflows/editor';

export default async function WorkflowPage({ params }: PageProps<'/workflows/[id]'>) {
  return <Editor id={(await params).id} />;
}
