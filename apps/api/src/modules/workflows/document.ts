import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';

const runs = (text: string) => text.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((t) => (/^\*\*[^*]+\*\*$/.test(t) ? new TextRun({ text: t.slice(2, -2), bold: true }) : new TextRun(t)));

/** A Word file from simple text: # headings, - lists, 1. lists and **bold**. Word itself brings the letters of every language. */
export async function wordFile(title: string, content: string): Promise<Buffer> {
  const children = content.split(/\r?\n/).map((line) => {
    const [, marks, head] = /^(#{1,3})\s+(.*)$/.exec(line) ?? [];
    if (marks) return new Paragraph({ heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][marks.length - 1], children: runs(head!) });
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    return bullet ? new Paragraph({ bullet: { level: 0 }, children: runs(bullet[1]!) }) : new Paragraph({ children: runs(line), spacing: { after: 120 } });
  });
  return Packer.toBuffer(new Document({ title, creator: 'OmniAI', sections: [{ children }] }));
}
