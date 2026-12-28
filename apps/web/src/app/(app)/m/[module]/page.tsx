import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Button } from '@/components/ui';
import { MODULES, type ModuleKey } from '@/lib/nav';

/** Says plainly that a module is not built yet. Each one is replaced by its own route when it ships. */
export default async function ModulePage({ params }: PageProps<'/m/[module]'>) {
  const { module } = await params;
  if (!Object.hasOwn(MODULES, module)) notFound();
  const key = module as ModuleKey;
  const t = await getTranslations();
  const { icon: Icon, phase } = MODULES[key];
  return (
    <div className="max-w-lg py-8 sm:py-16">
      <Icon className="mb-5 size-9 text-violet" strokeWidth={1.6} />
      <h1 className="text-3xl font-bold tracking-tight">{t(`nav.${key}`)}</h1>
      <p className="mt-3 text-lg">{t(`modules.${key}`)}</p>
      <p className="mt-3 text-muted">{t('modules.notBuilt', { n: phase })}</p>
      <Button asChild variant="secondary" className="mt-7"><Link href="/">{t('modules.back')}</Link></Button>
    </div>
  );
}
