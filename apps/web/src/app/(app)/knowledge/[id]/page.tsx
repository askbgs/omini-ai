import { KnowledgeBase } from '@/features/knowledge/knowledge-base';

export default async function KnowledgeBasePage({ params }: PageProps<'/knowledge/[id]'>) {
  return <KnowledgeBase id={(await params).id} />;
}
