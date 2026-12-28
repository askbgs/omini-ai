export interface Chunk { content: string; /** "Page 3", "Sheet Prices": where a reader finds it. */ location: string | null }

const MARKER = /^\[(Page \d+|Sheet .+)\]$/;
const TABLES = /csv|spreadsheet/;

/**
 * Cuts text into passages of about `size` characters that share `overlap` characters with their
 * neighbour. Breaks between paragraphs where it can, then lines, then sentences, then words.
 * Table rows are kept whole, and every passage of a table starts with its header row.
 */
export function chunkText(text: string, options: { size: number; overlap: number; mimeType: string }): Chunk[] {
  const { size, overlap } = options;
  const table = TABLES.test(options.mimeType);
  return sections(text).flatMap(({ location, body }) => {
    const header = table ? (body.split('\n')[0] ?? '').slice(0, Math.floor(size / 3)) : '';
    const rows = table ? body.slice(body.indexOf('\n') + 1 || body.length) : body;
    const room = size - header.length;
    const out: Chunk[] = [];
    let current = '';
    const push = () => { if (current.trim()) out.push({ location, content: (header ? `${header}\n` : '') + current.trim() }); };
    for (const piece of split(rows, room, table ? ['\n'] : ['\n\n', '\n', '. ', ' '])) {
      if (current && current.length + piece.length > room) {
        push();
        const keep = Math.min(overlap, Math.max(0, room - piece.length));
        current = keep && !table ? tail(current, keep) : '';
      }
      current += piece;
    }
    push();
    // A table with a header and nothing else is still worth finding.
    return out.length || !header.trim() ? out : [{ location, content: header }];
  });
}

function sections(text: string) {
  const out: { location: string | null; body: string }[] = [{ location: null, body: '' }];
  for (const line of text.split('\n')) {
    const marker = MARKER.exec(line.trim());
    if (marker) out.push({ location: marker[1]!, body: '' });
    else out.at(-1)!.body += `${line}\n`;
  }
  return out.map((s) => ({ ...s, body: s.body.trim() })).filter((s) => s.body);
}

/** Pieces no longer than `max` that join back into the original text. */
function split(text: string, max: number, separators: string[]): string[] {
  if (text.length <= max && !separators.includes('\n\n')) return [text];
  const [separator, ...rest] = separators;
  if (separator === undefined) return hardSplit(text, max);
  const parts = text.split(separator).map((p, i, all) => (i < all.length - 1 ? p + separator : p)).filter(Boolean);
  return parts.flatMap((p) => (p.length > max ? split(p, max, rest) : [p]));
}

/** Never cuts inside a letter: Tamil and Sinhala letters can be several code points. */
function hardSplit(text: string, max: number): string[] {
  const out: string[] = [''];
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (out.at(-1)!.length + segment.length > max) out.push('');
    out[out.length - 1] += segment;
  }
  return out;
}

function tail(text: string, length: number): string {
  const cut = text.slice(-length);
  const start = cut.search(/\s/);
  return start === -1 ? '' : cut.slice(start + 1);
}
