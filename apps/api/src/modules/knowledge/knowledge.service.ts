import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { embeddingCost, getEmbeddingSettings, searchChunks, toMillicredits, textsCost, type Passage, type SearchFilter } from '@omniai/ai';
import { CreditsService, type KnowledgeBase, type KnowledgeDocument, type Prisma, type Tx } from '@omniai/database';
import {
  MAX_DOCUMENTS, MAX_KNOWLEDGE_BASES, MILLICREDITS, type DocumentItem, type ErrorCode, type KnowledgeBaseDetail, type KnowledgeBaseItem, type PassageItem, type Visibility,
} from '@omniai/shared';
import { JOB_DEFAULTS, QUEUES, type KnowledgeJob } from '@omniai/shared/server';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { OrgContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, LOGGER, REDIS } from '../../common/infra.module.js';
import { AiService } from '../ai/ai.service.js';
import { AuditService } from '../audit/audit.service.js';
import { readFile } from '../chat/files.js';

const MAX_TEXT = 1_000_000;
const PERSONAL_NAME = { en: 'My documents', ta: 'என் ஆவணங்கள்', si: 'මගේ ලේඛන' } as const;
/** A private document is visible to the person who added it and to nobody else, whatever their role. */
const visibleTo = (userId: string) => ({ OR: [{ visibility: 'WORKSPACE' as const }, { createdById: userId }] });
const without = { text: true } as const;
/** The personal documents of someone else do not exist, not even for administrators. */
const openTo = (userId: string) => ({ OR: [{ ownerId: null }, { ownerId: userId }] });

@Injectable()
export class KnowledgeService implements OnApplicationShutdown {
  private readonly queue: Queue<KnowledgeJob>;

  constructor(
    private readonly db: Database,
    private readonly ai: AiService,
    private readonly credits: CreditsService,
    private readonly audit: AuditService,
    @Inject(REDIS) redis: Redis,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {
    this.queue = new Queue(QUEUES.knowledge, { connection: redis, defaultJobOptions: { ...JOB_DEFAULTS, attempts: 4 } });
  }

  async onApplicationShutdown() {
    await this.queue.close().catch(() => undefined);
  }

  list(ctx: OrgContext): Promise<KnowledgeBaseItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const [bases, counts] = await Promise.all([
        tx.knowledgeBase.findMany({ where: openTo(ctx.user.id), orderBy: { name: 'asc' } }),
        tx.knowledgeDocument.groupBy({ by: ['knowledgeBaseId', 'status'], where: visibleTo(ctx.user.id), _count: true }),
      ]);
      return bases.map((b) => this.item(ctx, b, counts.filter((c) => c.knowledgeBaseId === b.id)));
    });
  }

  async detail(ctx: OrgContext, id: string): Promise<KnowledgeBaseDetail> {
    const { model } = await getEmbeddingSettings(this.db.system);
    return this.db.tenant(ctx.org.id, async (tx) => {
      const b = await this.base(tx, ctx, id);
      const counts = await tx.knowledgeDocument.groupBy({ by: ['knowledgeBaseId', 'status'], where: { knowledgeBaseId: id, ...visibleTo(ctx.user.id) }, _count: true });
      return { ...this.item(ctx, b, counts), chunkSize: b.chunkSize, chunkOverlap: b.chunkOverlap, embeddingModel: b.embeddingModel, outdated: b.embeddingModel !== model };
    });
  }

  async create(ctx: OrgContext, input: { name: string; description: string; chunkSize: number; chunkOverlap: number }) {
    const { model } = await getEmbeddingSettings(this.db.system);
    return this.db.tenant(ctx.org.id, async (tx) => {
      if ((await tx.knowledgeBase.count({ where: { ownerId: null } })) >= MAX_KNOWLEDGE_BASES) throw new AppError(409, 'LIMIT_REACHED');
      const { id } = await tx.knowledgeBase.create({ data: { ...input, organizationId: ctx.org.id, createdById: ctx.user.id, embeddingModel: model } });
      await this.audit.record(tx, ctx, 'knowledge.created', ctx.org.id, { name: input.name });
      return { id };
    });
  }

  /** The documents of one person, made when they are first needed. */
  async personal(ctx: OrgContext): Promise<{ id: string }> {
    const { model } = await getEmbeddingSettings(this.db.system);
    return this.db.tenant(ctx.org.id, async (tx) => {
      await tx.knowledgeBase.createMany({ data: [{ organizationId: ctx.org.id, createdById: ctx.user.id, ownerId: ctx.user.id, name: PERSONAL_NAME[ctx.user.locale], embeddingModel: model }], skipDuplicates: true });
      return tx.knowledgeBase.findFirstOrThrow({ where: { ownerId: ctx.user.id }, select: { id: true } });
    });
  }

  /** New passage sizes only apply to documents indexed afterwards. */
  async update(ctx: OrgContext, id: string, input: { name: string; description: string; chunkSize: number; chunkOverlap: number }) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      this.assertManage(ctx, await this.base(tx, ctx, id));
      await tx.knowledgeBase.update({ where: { id }, data: input });
    });
  }

  async remove(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const base = await this.base(tx, ctx, id);
      this.assertManage(ctx, base);
      await tx.knowledgeBase.delete({ where: { id } });
      await this.audit.record(tx, ctx, 'knowledge.removed', ctx.org.id, { name: base.name });
    });
  }

  documents(ctx: OrgContext, id: string): Promise<DocumentItem[]> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const base = await this.base(tx, ctx, id);
      const rows = await tx.knowledgeDocument.findMany({ where: { knowledgeBaseId: id, ...visibleTo(ctx.user.id) }, omit: without, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
      return rows.map((d) => this.document(ctx, base, d));
    });
  }

  async upload(ctx: OrgContext, id: string, name: string, bytes: Buffer, visibility: Visibility) {
    const file = await readFile(name, bytes, MAX_TEXT);
    if (file.kind !== 'DOCUMENT') throw new AppError(415, 'FILE_UNSUPPORTED');
    return this.add(ctx, id, { source: 'FILE', name: name.slice(0, 200), mimeType: file.mimeType, size: bytes.length, text: file.text, truncated: file.truncated, visibility });
  }

  addWebsite(ctx: OrgContext, id: string, url: string, visibility: Visibility) {
    return this.add(ctx, id, { source: 'WEBSITE', name: url.slice(0, 200), url, mimeType: 'text/html', visibility });
  }

  private async add(ctx: OrgContext, id: string, data: Omit<Prisma.KnowledgeDocumentUncheckedCreateInput, 'organizationId' | 'knowledgeBaseId'>): Promise<DocumentItem> {
    const [base, doc] = await this.db.tenant(ctx.org.id, async (tx) => {
      const base = await this.base(tx, ctx, id);
      if ((await tx.knowledgeDocument.count({ where: { knowledgeBaseId: id } })) >= MAX_DOCUMENTS) throw new AppError(409, 'LIMIT_REACHED');
      return [base, await tx.knowledgeDocument.create({ data: { ...data, ...(base.ownerId && { visibility: 'PRIVATE' as const }), organizationId: ctx.org.id, knowledgeBaseId: id, createdById: ctx.user.id }, omit: without })] as const;
    });
    await this.enqueue(ctx, [doc]);
    return this.document(ctx, base, doc);
  }

  async updateDocument(ctx: OrgContext, id: string, documentId: string, visibility: Visibility) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const doc = await this.manageable(tx, ctx, id, documentId);
      if (visibility === 'WORKSPACE' && (await this.base(tx, ctx, id)).ownerId) throw new AppError(409, 'FORBIDDEN');
      // Only its owner may hide a document, or it would vanish for the person who hid it.
      if (visibility === 'PRIVATE' && doc.createdById !== ctx.user.id) throw new AppError(403, 'FORBIDDEN');
      await tx.knowledgeDocument.update({ where: { id: documentId }, data: { visibility } });
    });
  }

  async removeDocument(ctx: OrgContext, id: string, documentId: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const doc = await this.manageable(tx, ctx, id, documentId);
      await tx.knowledgeDocument.delete({ where: { id: documentId } });
      await this.audit.record(tx, ctx, 'knowledge.document_removed', ctx.org.id, { name: doc.visibility === 'WORKSPACE' ? doc.name : '•••' });
    });
  }

  async reindexDocument(ctx: OrgContext, id: string, documentId: string) {
    const doc = await this.db.tenant(ctx.org.id, async (tx) => {
      await this.manageable(tx, ctx, id, documentId);
      return tx.knowledgeDocument.update({ where: { id: documentId }, data: { status: 'QUEUED', errorCode: null, revision: { increment: 1 } }, omit: without });
    });
    await this.enqueue(ctx, [doc]);
  }

  /** Also moves the base to the platform's current embedding model. */
  async reindexAll(ctx: OrgContext, id: string) {
    const { model } = await getEmbeddingSettings(this.db.system);
    const docs = await this.db.tenant(ctx.org.id, async (tx) => {
      this.assertManage(ctx, await this.base(tx, ctx, id));
      await tx.knowledgeBase.update({ where: { id }, data: { embeddingModel: model } });
      await tx.knowledgeChunk.deleteMany({ where: { knowledgeBaseId: id } });
      await tx.knowledgeDocument.updateMany({ where: { knowledgeBaseId: id }, data: { status: 'QUEUED', errorCode: null, revision: { increment: 1 } } });
      return tx.knowledgeDocument.findMany({ where: { knowledgeBaseId: id }, omit: without });
    });
    await this.enqueue(ctx, docs);
  }

  /** The search box on the knowledge page. */
  async search(ctx: OrgContext, id: string, input: { query: string; limit: number; source?: 'FILE' | 'WEBSITE'; documentIds?: string[] }): Promise<PassageItem[]> {
    const startedAt = performance.now();
    await this.db.tenant(ctx.org.id, (tx) => this.base(tx, ctx, id));
    const [settings, embedding] = await Promise.all([this.ai.settings(), getEmbeddingSettings(this.db.system)]);
    const { query, ...filter } = input;
    const hold = await this.db.tenant(ctx.org.id, (tx) => this.credits.reserve(tx, ctx.org.id, { amount: toMillicredits(textsCost([query], embedding), settings) || 1n, module: 'knowledge', idempotencyKey: `search:${randomUUID()}` }));
    try {
      const { passages, calls } = await this.retrieve(ctx.org.id, query, { ...filter, knowledgeBaseIds: [id], userId: ctx.user.id });
      await this.db.tenant(ctx.org.id, async (tx) => {
        const cost = calls.reduce((n, c) => n + c.costUsd, 0);
        await this.credits.settle(tx, ctx.org.id, hold.id, toMillicredits(cost, settings));
        for (const c of calls) await tx.usageRecord.create({ data: { ...c, costUsd: c.costUsd.toFixed(9), millicredits: toMillicredits(c.costUsd, settings), organizationId: ctx.org.id, userId: ctx.user.id, module: 'knowledge', provider: 'OPENROUTER', status: 'COMPLETE', durationMs: Math.round(performance.now() - startedAt), requestId: ctx.requestId } });
      });
      return passages;
    } catch (error) {
      await this.db.tenant(ctx.org.id, (tx) => this.credits.release(tx, ctx.org.id, hold.id));
      throw error;
    }
  }

  /** Finds passages for a question. The caller pays for `calls`. Bases outside the workspace are ignored, not reported. */
  async retrieve(orgId: string, query: string, filter: SearchFilter): Promise<{ passages: PassageItem[]; calls: { model: string; inputTokens: number; costUsd: number; costExact: boolean }[] }> {
    const bases = await this.db.tenant(orgId, (tx) => tx.knowledgeBase.findMany({ where: { id: { in: filter.knowledgeBaseIds }, ...openTo(filter.userId) }, select: { id: true, embeddingModel: true } }));
    const [provider, settings, embedding] = await Promise.all([this.ai.provider(), this.ai.settings(), getEmbeddingSettings(this.db.system)]);
    const calls = [];
    const found: (Passage & { rank: number })[] = [];
    // Vectors of different models cannot be compared, so each model gets its own search.
    for (const model of new Set(bases.map((b) => b.embeddingModel))) {
      const group = bases.filter((b) => b.embeddingModel === model);
      const { vectors, usage } = await provider.embed(model, [query], { allowDataCollection: settings.allowDataCollection });
      calls.push({ model, inputTokens: usage.inputTokens, costUsd: usage.costUsd ?? embeddingCost(usage.inputTokens, embedding), costExact: usage.costUsd !== null });
      found.push(...(await this.db.tenant(orgId, (tx) => searchChunks(tx, query, vectors[0]!, { ...filter, knowledgeBaseIds: group.map((b) => b.id) }))));
    }
    const passages = found.sort((a, b) => b.rank - a.rank).slice(0, filter.limit).map(({ rank: _, ...p }) => p);
    return { passages, calls };
  }

  private async enqueue(ctx: OrgContext, docs: { id: string; revision: number }[]) {
    try {
      await this.queue.addBulk(docs.map((d) => ({ name: 'index', data: { organizationId: ctx.org.id, documentId: d.id, revision: d.revision, requestId: ctx.requestId }, opts: { jobId: `${d.id}-${d.revision}` } })));
    } catch (error) {
      // The documents stay queued in the database, and the hourly cleanup sends them again.
      this.logger.error({ requestId: ctx.requestId, err: (error as Error).message }, 'could not queue documents');
    }
  }

  private async base(tx: Tx, ctx: OrgContext, id: string) {
    const base = await tx.knowledgeBase.findFirst({ where: { id, ...openTo(ctx.user.id) } });
    if (!base) throw new AppError(404, 'NOT_FOUND');
    return base;
  }

  private canManage = (ctx: OrgContext, base: KnowledgeBase) => base.createdById === ctx.user.id || ctx.org.permissions.includes('knowledge.manage');

  private assertManage(ctx: OrgContext, base: KnowledgeBase) {
    if (!this.canManage(ctx, base)) throw new AppError(403, 'FORBIDDEN');
  }

  /** People manage what they added; the owner of the base and administrators manage all they can see. */
  private async manageable(tx: Tx, ctx: OrgContext, id: string, documentId: string) {
    const base = await this.base(tx, ctx, id);
    const doc = await tx.knowledgeDocument.findFirst({ where: { id: documentId, knowledgeBaseId: id, ...visibleTo(ctx.user.id) }, omit: without });
    if (!doc) throw new AppError(404, 'NOT_FOUND');
    if (doc.createdById !== ctx.user.id && !this.canManage(ctx, base)) throw new AppError(403, 'FORBIDDEN');
    return doc;
  }

  private item(ctx: OrgContext, b: KnowledgeBase, counts: { status: string; _count: number }[]): KnowledgeBaseItem {
    const sum = (rows: typeof counts) => rows.reduce((n, c) => n + c._count, 0);
    return { id: b.id, name: b.name, description: b.description, documents: sum(counts), ready: sum(counts.filter((c) => c.status === 'READY')), mine: b.createdById === ctx.user.id, canManage: this.canManage(ctx, b), updatedAt: b.updatedAt.toISOString() };
  }

  private document(ctx: OrgContext, base: KnowledgeBase, d: Omit<KnowledgeDocument, 'text'>): DocumentItem {
    return {
      id: d.id, name: d.name, source: d.source, url: d.url, size: d.size, status: d.status, errorCode: d.errorCode as ErrorCode | null, truncated: d.truncated, visibility: d.visibility,
      chunks: d.chunkCount, credits: Number(d.millicredits) / MILLICREDITS, canManage: d.createdById === ctx.user.id || this.canManage(ctx, base), createdAt: d.createdAt.toISOString(),
    };
  }
}
