import { EditAgent } from '@/features/agents/agent-form';

export default async function EditAgentPage({ params }: PageProps<'/agents/[id]/edit'>) {
  return <EditAgent id={(await params).id} />;
}
