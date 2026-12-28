import { Storyboard } from '@/features/media/storyboards';

export default async function StoryboardPage({ params }: PageProps<'/videos/storyboards/[id]'>) {
  return <Storyboard id={(await params).id} />;
}
