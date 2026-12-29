'use client';
import { MAX_SCENES, type CharacterItem, type GenerationItem, type Scene, type StoryboardDetail, type StoryboardItem } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, ConfirmDialog, controlStyles, ErrorNote, Skeleton, TextArea, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useDropFrom, useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { isActive, useMediaReload, useSetup } from './data';
import { Failed, Waiting } from './history';
import { Choice, StartButton, Studio, VideoHeader } from './parts';
import { resolveVideo, VIDEO_DEFAULTS, videoEstimate, VideoSettings, type VideoChoices, type VideoModel } from './video-settings';

export const Storyboards = () => <Studio title={<VideoHeader />}><List /></Studio>;

function List() {
  const t = useTranslations('media');
  const format = useFormat();
  const router = useRouter();
  const { org } = useWorkspace();
  const { data, error, refetch } = useOrgQuery<StoryboardItem[]>('/media/storyboards');
  const [idea, setIdea] = useState('');
  const [scenes, setScenes] = useState(4);
  const create = useMutation({ mutationFn: () => api<{ id: string }>('/media/storyboards', { method: 'POST', body: { idea, scenes }, org: org.id }), onSuccess: ({ id }) => router.push(`/videos/storyboards/${id}`) });
  return (
    <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-2 lg:gap-10">
      <form method="post" className="space-y-5 rounded-3xl bg-panel p-5 sm:p-7" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <TextArea label={t('storyIdea')} hint={t('storyHint')} rows={5} maxLength={4000} placeholder={t('storyPlaceholder')} value={idea} onChange={(e) => setIdea(e.target.value)} />
        <Choice label={t('sceneCount')} value={scenes} options={[2, 3, 4, 6, 8]} onChange={setScenes} />
        {create.error && <ErrorNote error={create.error} />}
        <Button type="submit" busy={create.isPending} disabled={!idea.trim()}>{t(create.isPending ? 'planning' : 'planScenes')}</Button>
      </form>
      <section>
        <h2 className="mb-3 text-lg font-bold">{t('yourStoryboards')}</h2>
        {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
        {!data && !error && <Skeleton className="h-32" />}
        {data?.length === 0 && <p className="text-muted">{t('storyboardsEmpty')}</p>}
        <ul className="divide-y">{data?.map((b) => <li key={b.id}><Link href={`/videos/storyboards/${b.id}`} className="-mx-3 flex items-center justify-between gap-4 rounded-xl px-3 py-3.5 hover:bg-raised"><span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{b.title}</span><span className="shrink-0 text-sm text-muted">{t('sceneTotal', { count: b.scenes })}, {format.ago(b.updatedAt)}</span></Link></li>)}</ul>
      </section>
    </div>
  );
}

export function Storyboard({ id }: { id: string }) {
  const t = useTranslations('media');
  return <Studio kind="VIDEO" title={<Link href="/videos/storyboards" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" />{t('storyboards')}</Link>}><Load id={id} /></Studio>;
}

function Load({ id }: { id: string }) {
  const { data, error, refetch } = useOrgQuery<StoryboardDetail>(`/media/storyboards/${id}`, { refetchInterval: (q) => (q.state.data?.generations.some(isActive) ? 5000 : false) });
  if (error && !data) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  return data ? <Editor key={data.id} board={data} /> : <Skeleton className="h-80 rounded-3xl" />;
}

type Draft = Omit<Scene, 'generationId'>;
const strip = ({ generationId: _, ...s }: Scene): Draft => s;

function Editor({ board }: { board: StoryboardDetail }) {
  const t = useTranslations('media');
  const toast = useToast();
  const errorText = useErrorText();
  const router = useRouter();
  const { org } = useWorkspace();
  const reload = useMediaReload();
  const { data: setup } = useSetup();
  const { data: characters } = useOrgQuery<CharacterItem[]>('/media/characters');
  const models = setup!.models.filter((m): m is VideoModel => m.kind === 'VIDEO');
  const [title, setTitle] = useState(board.title);
  const [scenes, setScenes] = useState<Draft[]>(() => board.scenes.map(strip));
  const [choices, setChoices] = useState<VideoChoices>(VIDEO_DEFAULTS);
  const [deleting, setDeleting] = useState(false);
  const { body } = resolveVideo(choices, models);
  const changed = title !== board.title || JSON.stringify(scenes) !== JSON.stringify(board.scenes.map(strip));
  const put = () => api(`/media/storyboards/${board.id}`, { method: 'PUT', body: { title, scenes }, org: org.id });
  const save = useMutation({ mutationFn: put, onSuccess: reload, onError: (e) => toast(errorText(e), true) });
  const film = useMutation({
    mutationFn: async (s: Draft) => { if (changed) await put(); return api<GenerationItem>('/videos/generate', { method: 'POST', org: org.id, body: { ...body, prompt: s.prompt, scene: { storyboardId: board.id, sceneId: s.id } } }); },
    onSettled: reload, onError: (e) => toast(errorText(e), true),
  });
  const drop = useDropFrom();
  const remove = useMutation({ mutationFn: () => api(`/media/storyboards/${board.id}`, { method: 'DELETE', org: org.id }), onSuccess: async () => { drop('/media/storyboards', board.id); router.push('/videos/storyboards'); await reload(); }, onError: (e) => { setDeleting(false); toast(errorText(e), true); } });
  const edit = (id: string, change: Partial<Draft>) => setScenes((all) => all.map((s) => (s.id === id ? { ...s, ...change } : s)));
  const move = (i: number, by: number) => setScenes((all) => { const next = [...all]; [next[i], next[i + by]] = [next[i + by]!, next[i]!]; return next; });
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <input aria-label={t('storyTitle')} value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} className="min-w-0 flex-1 basis-60 rounded-xl bg-transparent text-3xl font-extrabold tracking-tight hover:bg-panel focus:bg-panel" />
        <Button variant="secondary" busy={save.isPending} disabled={!changed || !title.trim()} onClick={() => save.mutate()}>{t(changed ? 'save' : 'saved')}</Button>
        <Button variant="ghost" size="icon" aria-label={t('deleteStoryboard')} onClick={() => setDeleting(true)}><Trash2 /></Button>
      </div>
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <ol className="space-y-4">
          {scenes.map((s, i) => {
            const g = board.generations.find((x) => x.id === board.scenes.find((b) => b.id === s.id)?.generationId);
            const video = g?.assets[0];
            return (
              <li key={s.id} className="rounded-3xl bg-panel p-5">
                <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-raised text-sm font-bold tabular-nums">{i + 1}</span>
                  <input aria-label={t('sceneTitle', { n: i + 1 })} value={s.title} maxLength={120} onChange={(e) => edit(s.id, { title: e.target.value })} className="min-h-10 min-w-0 flex-1 basis-40 rounded-lg bg-transparent px-2 text-lg font-semibold hover:bg-raised focus:bg-raised" />
                  <Button variant="ghost" size="icon" aria-label={t('moveUp', { n: i + 1 })} disabled={i === 0} className="disabled:opacity-30" onClick={() => move(i, -1)}><ArrowUp /></Button>
                  <Button variant="ghost" size="icon" aria-label={t('moveDown', { n: i + 1 })} disabled={i === scenes.length - 1} className="disabled:opacity-30" onClick={() => move(i, 1)}><ArrowDown /></Button>
                  <Button variant="ghost" size="icon" aria-label={t('deleteScene', { n: i + 1 })} onClick={() => setScenes((all) => all.filter((x) => x.id !== s.id))}><Trash2 /></Button>
                </div>
                <textarea aria-label={t('scenePrompt', { n: i + 1 })} value={s.prompt} rows={3} maxLength={4000} onChange={(e) => edit(s.id, { prompt: e.target.value })} className={cn(controlStyles, 'leading-relaxed [field-sizing:content] min-h-24')} />
                {!!characters?.length && (
                  <div role="group" aria-label={t('characters')} className="mt-3 flex flex-wrap gap-1.5">
                    {characters.map((c) => { const on = s.characterIds.includes(c.id); return <button key={c.id} type="button" aria-pressed={on} disabled={!on && s.characterIds.length >= 4} onClick={() => edit(s.id, { characterIds: on ? s.characterIds.filter((x) => x !== c.id) : [...s.characterIds, c.id] })} className={cn('min-h-9 rounded-full px-3.5 text-sm font-medium', on ? 'bg-fill text-on-fill' : 'bg-raised text-muted hover:text-ink')}>{c.name}</button>; })}
                  </div>
                )}
                <div className="mt-4 space-y-3">
                  {g && isActive(g) && <Waiting g={g} />}
                  {g?.status === 'FAILED' && <Failed g={g} />}
                  {video && <video src={video.url} controls playsInline preload="metadata" aria-label={s.title} className="max-h-96 w-full rounded-2xl bg-black" />}
                  {!(g && isActive(g)) && <StartButton size="sm" label={t(video ? 'filmAgain' : 'film')} busy={film.isPending && film.variables.id === s.id} disabled={!s.prompt.trim() || film.isPending || !title.trim()} onStart={() => film.mutate(s)} estimate={videoEstimate(body, 0, s.characterIds.length)} />}
                </div>
              </li>
            );
          })}
          {scenes.length < MAX_SCENES && <li><Button variant="secondary" onClick={() => setScenes((all) => [...all, { id: crypto.randomUUID(), title: '', prompt: '', characterIds: [] }])}><Plus />{t('addScene')}</Button></li>}
        </ol>
        <aside className="space-y-5 rounded-3xl bg-panel p-5 lg:sticky lg:top-24">
          <h2 className="text-lg font-bold">{t('allScenes')}</h2>
          <VideoSettings value={choices} models={models} onChange={(c) => setChoices((v) => ({ ...v, ...c }))} />
          <p className="text-sm text-muted">{t('sceneNote')}</p>
        </aside>
      </div>
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} busy={remove.isPending} onConfirm={() => remove.mutate()} title={t('deleteStoryboard')} body={t('deleteStoryboardBody')} action={t('delete')} />
    </>
  );
}
