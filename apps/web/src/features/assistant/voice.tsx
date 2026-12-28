'use client';
import { MAX_SPEECH_SECONDS } from '@omniai/shared';
import { LoaderCircle, Mic, Square, Volume2, VolumeX } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Button, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { ApiError } from '@/lib/api';

/** Records, stops by itself after two minutes, and hands over the words. */
export function MicButton({ disabled, onText }: { disabled: boolean; onText: (text: string) => void }) {
  const t = useTranslations('asst');
  const toast = useToast(), errorText = useErrorText();
  const { org } = useWorkspace();
  const [state, setState] = useState<'idle' | 'recording' | 'sending'>('idle');
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; recorder.current?.stop(); }; }, []);
  useEffect(() => {
    if (state !== 'recording') return;
    const startedAt = Date.now();
    const timer = setInterval(() => { const s = Math.floor((Date.now() - startedAt) / 1000); setSeconds(s); if (s >= MAX_SPEECH_SECONDS) recorder.current?.stop(); }, 250);
    return () => clearInterval(timer);
  }, [state]);

  const send = async (sound: Blob) => {
    setState('sending');
    try {
      const body = new FormData();
      body.append('file', sound, 'speech');
      const res = await fetch('/api/v1/assistant/transcribe', { method: 'POST', body, headers: { 'x-organization-id': org.id } }).catch(() => { throw new ApiError('NETWORK'); });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new ApiError(json?.error?.code ?? 'SERVICE_UNAVAILABLE');
      onText((json as { text: string }).text);
    } catch (e) { toast(errorText(e), true); } finally { setState('idle'); }
  };
  const start = async () => {
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices) return toast(t('noMic'), true);
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast(t('micRefused'), true); }
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((x) => MediaRecorder.isTypeSupported(x));
    const r = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 32_000 }), parts: Blob[] = [];
    r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    r.onstop = () => { for (const track of stream.getTracks()) track.stop(); if (!gone.current) void send(new Blob(parts, { type: r.mimeType })); };
    recorder.current = r;
    setSeconds(0);
    r.start();
    setState('recording');
  };

  if (state === 'recording') return (
    <Button size="sm" variant="secondary" className="min-h-10 bg-bad/15 text-bad hover:bg-bad/25" aria-label={t('stopRecording')} onClick={() => recorder.current?.stop()}>
      <Square className="size-3! fill-current" /><span role="timer" className="tabular-nums">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
    </Button>
  );
  return <Button size="icon" variant="ghost" aria-label={t(state === 'sending' ? 'listening' : 'speak')} title={t('speak')} disabled={disabled || state === 'sending'} onClick={() => void start()}>{state === 'sending' ? <LoaderCircle className="size-[18px]! animate-spin" /> : <Mic className="size-[18px]!" />}</Button>;
}

/** The language follows from the letters: Tamil and Sinhala have their own. */
const languageOf = (text: string) => { const n = (r: RegExp) => text.match(r)?.length ?? 0, ta = n(/[\u0B80-\u0BFF]/g), si = n(/[\u0D80-\u0DFF]/g), en = n(/[a-z]/gi); return ta > si && ta * 2 > en ? 'ta' : si * 2 > en && si > 0 ? 'si' : 'en'; };
const spoken = (md: string) => md.replace(/```[\s\S]*?```/g, ' ').replace(/\[(\d+)\]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/[*_`#>|]/g, '').trim();

/** Reads aloud with a voice of the device, which costs nothing. Returns false when the device has none for the language. */
export function useSpeaker() {
  const [speaking, setSpeaking] = useState<string | null>(null);
  useEffect(() => { if (typeof speechSynthesis === 'undefined') return; speechSynthesis.getVoices(); return () => speechSynthesis.cancel(); }, []); // the list loads on first use
  const stop = () => { speechSynthesis.cancel(); setSpeaking(null); };
  const speak = (id: string, markdown: string): boolean => {
    if (typeof speechSynthesis === 'undefined') return false;
    const text = spoken(markdown), lang = languageOf(text), voices = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith(lang));
    const voice = voices.find((v) => /-(LK|IN|GB)$/i.test(v.lang)) ?? voices[0];
    if (!voice) return false;
    speechSynthesis.cancel();
    // Some browsers fall silent after a while in one long text, so it goes sentence by sentence.
    const parts = text.match(/[^.!?।\n]+[.!?।\n]*/g) ?? [];
    parts.forEach((p, i) => { const u = new SpeechSynthesisUtterance(p); u.voice = voice; u.lang = voice.lang; if (i === parts.length - 1) u.onend = () => setSpeaking(null); u.onerror = () => setSpeaking(null); speechSynthesis.speak(u); });
    setSpeaking(id);
    return true;
  };
  return { speaking, speak, stop };
}
export function SpeakButton({ id, text, speaker }: { id: string; text: string; speaker: ReturnType<typeof useSpeaker> }) {
  const t = useTranslations('asst');
  const toast = useToast();
  const on = speaker.speaking === id, label = t(on ? 'stopReading' : 'readAloud');
  return <Button variant="ghost" size="sm" className="size-9 min-h-0 p-0" aria-label={label} title={label} onClick={() => { if (on) speaker.stop(); else if (!speaker.speak(id, text)) toast(t('noVoice'), true); }}>{on ? <VolumeX /> : <Volume2 />}</Button>;
}
