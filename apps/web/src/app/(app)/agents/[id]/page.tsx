import { AgentStudio } from '@/features/agents/agent-studio';

export default async function AgentPage({ params }: PageProps<'/agents/[id]'>) {
  return <AgentStudio id={(await params).id} />;
}
