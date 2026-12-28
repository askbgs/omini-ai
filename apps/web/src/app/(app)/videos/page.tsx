import { VideoStudio } from '@/features/media/video-studio';

export default async function VideosPage({ searchParams }: PageProps<'/videos'>) {
  const { first } = await searchParams;
  return <VideoStudio first={typeof first === 'string' ? first : undefined} />;
}
