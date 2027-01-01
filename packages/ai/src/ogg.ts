/** The Opus packets of an Ogg file, as WhatsApp sends voice notes. Null for anything else. https://www.rfc-editor.org/rfc/rfc7845 */
export function readOgg(file: Uint8Array): { packets: Uint8Array[]; channels: number; seconds: number } | null {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength), packets: Uint8Array[] = [];
  let open: Uint8Array[] = [], stream: number | null = null, end = 0n;
  for (let at = 0; at + 27 <= file.length;) {
    if (view.getUint32(at) !== 0x4f676753 /* OggS */) return null;
    const count = file[at + 26]!, id = view.getUint32(at + 14, true), mine = (stream ??= id) === id;
    let from = at + 27 + count;
    if (from > file.length) break;
    if (mine) {
      const position = view.getBigInt64(at + 6, true);
      if (position > end) end = position;
      if (!(file[at + 5]! & 1)) open = []; // not a continuation: whatever was begun is lost
    }
    // A packet goes on for as long as its pieces are 255 bytes long, also into the next page.
    for (let i = 0; i < count; i++) {
      const size = file[at + 27 + i]!;
      if (mine) { open.push(file.subarray(from, from + size)); if (size < 255) { packets.push(join(open)); open = []; } }
      from += size;
    }
    at = from;
  }
  const head = packets[0], word = (p: Uint8Array | undefined) => (p ? String.fromCharCode(...p.subarray(0, 8)) : '');
  // Mapping 0 is one or two channels, which is all that a voice has.
  if (word(head) !== 'OpusHead' || head!.length < 19 || head![18] !== 0 || (head![9] !== 1 && head![9] !== 2) || word(packets[1]) !== 'OpusTags') return null;
  return { packets: packets.slice(2).filter((p) => p.length), channels: head![9]!, seconds: Number(end) / 48_000 };
}
const join = (parts: Uint8Array[]) => { if (parts.length === 1) return parts[0]!; const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } return all; };
