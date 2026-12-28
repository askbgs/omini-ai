'use client';
import { Check, Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { memo, useRef, useState, type ComponentProps } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';

function CodeBlock({ children, node: _, ...props }: ComponentProps<'pre'> & { node?: unknown }) {
  const t = useTranslations('chat');
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard.writeText(ref.current?.textContent ?? '').then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
  return (
    <div className="group/code relative">
      <pre ref={ref} {...props}>{children}</pre>
      <button type="button" onClick={copy} aria-label={t(copied ? 'copied' : 'copy')} className="absolute right-2 top-2 rounded-md border bg-panel p-2 text-muted hover:text-ink">
        {copied ? <Check className="size-3.5 text-good" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  );
}

/**
 * Model output is untrusted. Raw HTML is not rendered, and images become plain links: loading one
 * would let injected text send chat content to another site inside the image address.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-chat">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: false }]]}
        components={{
          pre: CodeBlock,
          a: ({ node: _, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer nofollow" />,
          img: ({ src, alt }) => <a href={typeof src === 'string' ? src : undefined} target="_blank" rel="noopener noreferrer nofollow">{alt || String(src)}</a>,
          table: ({ node: _, ...props }) => <div className="overflow-x-auto"><table {...props} /></div>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
