import { ShareAgent } from '@/features/agents/share';

export default async function SharePage({ params }: PageProps<'/agents/[id]/share'>) {
  return <ShareAgent id={(await params).id} />;
}
