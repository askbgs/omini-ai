import { NewAgent } from '@/features/agents/agent-form';

export default async function NewAgentPage({ searchParams }: PageProps<'/agents/new'>) {
  const { template, copy } = await searchParams;
  return <NewAgent template={typeof template === 'string' ? template : undefined} copyOf={typeof copy === 'string' ? copy : undefined} />;
}
