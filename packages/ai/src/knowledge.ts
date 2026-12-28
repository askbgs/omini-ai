import { Prisma, type PrismaClient, type Tx } from '@omniai/database';
import { z } from 'zod';
import { estimateTokens } from './pricing.js';

/** The model new knowledge bases use. bge-m3 reads English, Tamil and Sinhala, and is among the cheapest. */
export const embeddingSettingsSchema = z.object({ model: z.string().default('baai/bge-m3'), usdPerMillion: z.number().min(0).default(0.01) });
export type EmbeddingSettings = z.infer<typeof embeddingSettingsSchema>;
export const EMBEDDING_SETTING = 'embedding';

export async function getEmbeddingSettings(prisma: PrismaClient): Promise<EmbeddingSettings> {
  return embeddingSettingsSchema.parse((await prisma.systemSetting.findUnique({ where: { key: EMBEDDING_SETTING } }))?.value ?? {});
}

export const embeddingCost = (tokens: number, s: EmbeddingSettings) => (tokens * s.usdPerMillion) / 1e6;
export const textsCost = (texts: string[], s: EmbeddingSettings) => embeddingCost(texts.reduce((n, t) => n + estimateTokens(t), 0), s);

const STOP = new Set('a an and are as at be but by can did do does for from had has have how i if in into is it its me my not of on or our so than that the their then there these they this to us was we were what when where which who why will with you your'.split(' '));

/**
 * Words for exact-match search. PostgreSQL's own parser breaks Tamil and Sinhala words at their vowel
 * signs, so the splitting happens here: letters, their marks and digits stay together.
 */
export function wordsOf(text: string): string[] {
  const found = text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}\u200c\u200d]+/gu) ?? [];
  return [...new Set(found.map((w) => w.slice(0, 60)).filter((w) => !STOP.has(w)))];
}

export interface NewChunk { content: string; location: string | null; vector: number[] }

export async function insertChunks(tx: Tx, doc: { id: string; organizationId: string; knowledgeBaseId: string }, title: string, chunks: NewChunk[]) {
  for (let i = 0; i < chunks.length; i += 100) {
    const rows = chunks.slice(i, i + 100).map((c, j) => Prisma.sql`(${doc.organizationId}::uuid, ${doc.knowledgeBaseId}::uuid, ${doc.id}::uuid, ${i + j}, ${c.location}, ${c.content},
      ${JSON.stringify(c.vector)}::vector, array_to_tsvector(${wordsOf(`${title} ${c.content}`)}::text[]))`);
    await tx.$executeRaw`INSERT INTO knowledge_chunks (organization_id, knowledge_base_id, document_id, position, location, content, embedding, words) VALUES ${Prisma.join(rows)}`;
  }
}

export interface Passage {
  documentId: string; documentName: string; url: string | null; location: string | null; content: string;
  /** Closeness in meaning, 0 to 1. */
  similarity: number;
  /** Also contains words from the question. */
  wordMatch: boolean;
}
export interface SearchFilter { knowledgeBaseIds: string[]; userId: string; limit: number; documentIds?: string[]; source?: 'FILE' | 'WEBSITE' }

const CANDIDATES = 30;

/**
 * Hybrid search in one embedding space. Two rankings, by meaning and by shared words, are merged by
 * position (reciprocal rank fusion), because their scores cannot be compared directly.
 * Runs in a tenant transaction, and also hides colleagues' private documents.
 */
export async function searchChunks(tx: Tx, question: string, vector: number[], f: SearchFilter): Promise<(Passage & { rank: number })[]> {
  const words = wordsOf(question);
  // A prefix match finds a Tamil or Sinhala word with a case ending, too. Quotes keep the word from being read as an operator.
  const query = words.map((w) => `'${w.replace(/['\\]/g, '')}'${[...w].length > 2 ? ':*' : ''}`).join(' | ');
  const embedding = JSON.stringify(vector);
  return tx.$queryRaw<(Passage & { rank: number })[]>`
    WITH visible AS MATERIALIZED (
      SELECT c.id, c.embedding, c.words FROM knowledge_chunks c JOIN knowledge_documents d ON d.id = c.document_id
      WHERE c.knowledge_base_id = ANY(${f.knowledgeBaseIds}::uuid[]) AND d.status = 'READY'
        AND (d.visibility = 'WORKSPACE' OR d.created_by_id = ${f.userId}::uuid)
        ${f.documentIds?.length ? Prisma.sql`AND d.id = ANY(${f.documentIds}::uuid[])` : Prisma.empty}
        ${f.source ? Prisma.sql`AND d.source = ${f.source}::"DocumentSource"` : Prisma.empty}
    ), meaning AS (
      SELECT id, row_number() OVER (ORDER BY embedding <=> ${embedding}::vector, id) AS n FROM visible ORDER BY n LIMIT ${CANDIDATES}
    ), shared AS (
      SELECT id, row_number() OVER (ORDER BY ts_rank(words, q) DESC, id) AS n FROM visible, to_tsquery('simple', ${query}) q
      WHERE ${words.length > 0} AND words @@ q ORDER BY n LIMIT ${CANDIDATES}
    ), best AS (
      SELECT id, coalesce(1.0 / (60 + m.n), 0) + coalesce(1.0 / (60 + s.n), 0) AS rank, s.id IS NOT NULL AS matched
      FROM meaning m FULL JOIN shared s USING (id) ORDER BY rank DESC LIMIT ${f.limit}
    )
    SELECT d.id AS "documentId", d.name AS "documentName", d.url, c.location, c.content, best.rank::float8 AS rank, best.matched AS "wordMatch",
      greatest(0, 1 - (c.embedding <=> ${embedding}::vector))::float8 AS similarity
    FROM best JOIN knowledge_chunks c ON c.id = best.id JOIN knowledge_documents d ON d.id = c.document_id ORDER BY best.rank DESC, c.id`;
}

