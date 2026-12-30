import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { VisitorChat } from '@/features/visitors/chat';
import { publicAgent } from '@/lib/server';

export async function generateMetadata({ params }: PageProps<'/a/[key]'>): Promise<Metadata> {
  const a = await publicAgent((await params).key), title = a ? `${a.name}, ${a.business}` : 'OmniAI', description = a?.greeting || a?.description || undefined;
  // It belongs to the business: its name under the link, not our picture.
  return { title: { absolute: title }, description, openGraph: { type: 'website', title, description, siteName: a?.business }, twitter: { card: 'summary', title, description } };
}

export default async function Page({ params, searchParams }: PageProps<'/a/[key]'>) {
  const [{ key }, { embed }, t] = await Promise.all([params, searchParams, getTranslations('visitor')]), agent = await publicAgent(key);
  if (!agent) return <main className="mx-auto grid min-h-dvh max-w-md content-center p-6"><h1 className="text-2xl font-bold tracking-tight">{t('gone')}</h1><p className="mt-2 text-muted">{t('goneBody')}</p></main>;
  return <VisitorChat id={key} agent={agent} inWidget={embed === 'widget'} />;
}
