import { AssistantChat } from '@/features/assistant/chat';

export default async function AssistantPage({ searchParams }: PageProps<'/assistant'>) {
  const { thread } = await searchParams;
  const id = typeof thread === 'string' && /^[0-9a-f-]{36}$/.test(thread) ? thread : null;
  return <AssistantChat key={id} start={id} />;
}
