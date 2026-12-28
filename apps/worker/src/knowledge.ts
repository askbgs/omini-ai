import { AiError, chunkText, embeddingCost, getEmbeddingSettings, getSettings, insertChunks, resolveProvider, textsCost, toMillicredits, type NewChunk } from '@omniai/ai';
import { CreditsService, InsufficientCreditsError, withTenant, type PrismaClient } from '@omniai/database';
import type { ErrorCode } from '@omniai/shared';
import { aiConfig, readWebPage, SafeFetchError, type Env, type KnowledgeJob } from '@omniai/shared/server';

const BATCH = 64;
export const MAX_DOCUMENT_TEXT = 1_000_000;
const NOBODY = '00000000-0000-0000-0000-000000000000';
const PAGE_ERRORS = { blocked: 'PAGE_BLOCKED', unreachable: 'PAGE_UNREACHABLE', unsupported: 'PAGE_UNSUPPORTED', too_large: 'PAGE_TOO_LARGE' } as const;

/**
 * Turns one document into searchable passages. Safe to repeat: passages are replaced in one
 * transaction, and nothing is charged unless they were saved.
 */
export async function indexDocument(prisma: PrismaClient, env: Env, job: KnowledgeJob, attempt: { number: number; last: boolean }) {
  const { organizationId, documentId, revision } = job;
  const tenant = <T>(fn: Parameters<typeof withTenant<T>>[2]) => withTenant(prisma, organizationId, fn);
  const credits = new CreditsService();
  const startedAt = Date.now();

  const doc = await tenant(async (tx) => {
    const { count } = await tx.knowledgeDocument.updateMany({ where: { id: documentId, revision, status: { in: ['QUEUED', 'PROCESSING'] } }, data: { status: 'PROCESSING', errorCode: null } });
    return count ? tx.knowledgeDocument.findUniqueOrThrow({ where: { id: documentId }, include: { knowledgeBase: true } }) : null;
  });
  if (!doc) return { skipped: 'deleted or indexed again' };
  const base = doc.knowledgeBase;
  let holdId: string | undefined;
  try {
    let { name, text, truncated } = doc;
    if (doc.source === 'WEBSITE') {
      const page = await readWebPage(doc.url!, { privateHosts: env.PRIVATE_FETCH_HOSTS });
      name = page.title.slice(0, 200);
      truncated = page.text.length > MAX_DOCUMENT_TEXT;
      text = page.text.slice(0, MAX_DOCUMENT_TEXT);
    }
    const chunks = chunkText(text ?? '', { size: base.chunkSize, overlap: base.chunkOverlap, mimeType: doc.mimeType });
    if (!chunks.length) throw new AiError('AI_REJECTED', 'nothing to index');
    // The title gives a passage context it may not mention itself.
    const inputs = chunks.map((c) => `${name}\n${c.content}`);

    const [settings, embedding, provider] = await Promise.all([getSettings(prisma), getEmbeddingSettings(prisma), resolveProvider(prisma, aiConfig(env))]);
    const estimate = toMillicredits(textsCost(inputs, embedding), settings);
    holdId = (await tenant((tx) => credits.reserve(tx, organizationId, { amount: estimate || 1n, module: 'knowledge', idempotencyKey: `knowledge:${documentId}:${revision}:${attempt.number}:${startedAt}` }))).id;

    const ready: NewChunk[] = [];
    let costUsd = 0, tokens = 0, exact = true;
    for (let i = 0; i < inputs.length; i += BATCH) {
      const { vectors, usage } = await provider.embed(base.embeddingModel, inputs.slice(i, i + BATCH), { allowDataCollection: settings.allowDataCollection });
      vectors.forEach((vector, j) => ready.push({ ...chunks[i + j]!, vector }));
      tokens += usage.inputTokens;
      exact &&= usage.costUsd !== null;
      costUsd += usage.costUsd ?? embeddingCost(usage.inputTokens, embedding);
    }

    return await tenant(async (tx) => {
      // The document or the base may have changed while the vectors were made. Mixing two models would break search.
      const [current] = await tx.$queryRaw<{ ok: boolean }[]>`
        SELECT d.revision = ${revision} AND b.embedding_model = ${base.embeddingModel} AS ok
        FROM knowledge_documents d JOIN knowledge_bases b ON b.id = d.knowledge_base_id WHERE d.id = ${documentId}::uuid FOR UPDATE OF d FOR SHARE OF b`;
      if (!current?.ok) { await credits.release(tx, organizationId, holdId!); return { skipped: 'changed while indexing' }; }
      await tx.knowledgeChunk.deleteMany({ where: { documentId } });
      await insertChunks(tx, doc, name, ready);
      const hold = await credits.settle(tx, organizationId, holdId!, toMillicredits(costUsd, settings));
      const entry = await tx.creditTransaction.findFirst({ where: { reservationId: hold.id } });
      const charged = entry ? -entry.amount : 0n;
      await tx.knowledgeDocument.update({
        where: { id: documentId },
        data: { status: 'READY', name, text, truncated, size: doc.source === 'WEBSITE' ? Buffer.byteLength(text!) : doc.size, chunkCount: ready.length, indexedAt: new Date(), millicredits: { increment: charged } },
      });
      await tx.usageRecord.create({
        data: {
          organizationId, userId: doc.createdById ?? NOBODY, module: 'knowledge', provider: 'OPENROUTER', model: base.embeddingModel, status: 'COMPLETE',
          inputTokens: tokens, costUsd: costUsd.toFixed(9), costExact: exact, millicredits: charged, durationMs: Date.now() - startedAt, requestId: job.requestId,
        },
      });
      return { chunks: ready.length };
    });
  } catch (error) {
    if (holdId) await tenant((tx) => credits.release(tx, organizationId, holdId!));
    const code = codeOf(error);
    const temporary = code === 'AI_BUSY' || code === 'AI_UNAVAILABLE' || code === 'PAGE_UNREACHABLE' || code === 'INTERNAL';
    if (temporary && !attempt.last) throw error;
    await tenant(async (tx) => {
      // People who cannot top up the provider see a plain outage; the record keeps the real reason for administrators.
      await tx.knowledgeDocument.updateMany({ where: { id: documentId, revision }, data: { status: 'FAILED', errorCode: code === 'AI_BALANCE_LOW' ? 'AI_UNAVAILABLE' : code } });
      if (error instanceof AiError) await tx.usageRecord.create({ data: { organizationId, userId: doc.createdById ?? NOBODY, module: 'knowledge', provider: 'OPENROUTER', model: base.embeddingModel, status: 'FAILED', errorCode: code, durationMs: Date.now() - startedAt, requestId: job.requestId } });
    });
    return { failed: code, reason: (error as Error).message };
  }
}

function codeOf(error: unknown): ErrorCode {
  if (error instanceof AiError) return error.message === 'nothing to index' ? 'FILE_UNREADABLE' : error.code;
  if (error instanceof SafeFetchError) return PAGE_ERRORS[error.problem];
  if (error instanceof InsufficientCreditsError) return 'INSUFFICIENT_CREDITS';
  return 'INTERNAL';
}
