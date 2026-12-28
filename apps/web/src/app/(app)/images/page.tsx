import { ImageStudio } from '@/features/media/image-studio';

export default async function ImagesPage({ searchParams }: PageProps<'/images'>) {
  const { op, ref } = await searchParams;
  return <ImageStudio op={typeof op === 'string' ? op : undefined} reference={typeof ref === 'string' ? ref : undefined} />;
}
