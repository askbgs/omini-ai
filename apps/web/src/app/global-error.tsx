'use client';
import { useEffect } from 'react';
import { reportError } from '@/lib/report-error';

/** When even the frame of the page fails. Texts, colours and components may be what is broken, so this uses none of them. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => { if (!error.digest) reportError(error); }, [error]);
  return (
    <html lang="en">
      <body style={{ background: '#000', color: '#fff', fontFamily: 'system-ui, sans-serif', padding: '15vh 24px', maxWidth: 480, margin: '0 auto', lineHeight: 1.6 }}>
        <h1 style={{ fontSize: 24 }}>OmniAI</h1>
        <p>Something went wrong. Please load the page again.</p>
        <p lang="ta">ஏதோ தவறாகிவிட்டது. பக்கத்தை மீண்டும் ஏற்றவும்.</p>
        <p lang="si">යමක් වැරදුණා. කරුණාකර පිටුව නැවත පූරණය කරන්න.</p>
        <button type="button" onClick={() => location.reload()} style={{ background: '#ffd60a', color: '#000', border: 0, borderRadius: 12, padding: '12px 24px', fontSize: 16, fontWeight: 600, cursor: 'pointer' }}>↻ OmniAI</button>
      </body>
    </html>
  );
}
