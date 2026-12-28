import { Inject, Injectable } from '@nestjs/common';
import type { Conversation, ConversationMessage, Prisma, Tx } from '@omniai/database';
import {
  MILLICREDITS, type AttachmentItem, type ChatMessageItem, type ConversationDetail, type ConversationItem, type ErrorCode, type Page, type ShareAccess, type SharedConversation,
} from '@omniai/shared';
import { randomToken, sha256, type Env } from '@omniai/shared/server';
import type { OrgContext, RequestContext } from '../../common/context.js';
import { AppError } from '../../common/errors.js';
import { Database, ENV } from '../../common/infra.module.js';
import { AuditService } from '../audit/audit.service.js';
import { readFile } from './files.js';

const attachmentFields = { id: true, name: true, kind: true, size: true, truncated: true, messageId: true } satisfies Prisma.ConversationAttachmentSelect;
const summary = (c: Conversation): ConversationItem => ({ id: c.id, title: c.title, folderId: c.folderId, lastMessageAt: c.lastMessageAt.toISOString() });
const likeSafe = (q: string) => q.replace(/[\\%_]/g, '\\$&');

/** Every query here filters by the caller's user id: colleagues share a workspace, not their chats. */
@Injectable()
export class ChatService {
  constructor(private readonly db: Database, private readonly audit: AuditService, @Inject(ENV) private readonly env: Env) {}

  list(ctx: OrgContext, input: { q?: string; folderId?: string; cursor?: string; limit: number }): Promise<Page<ConversationItem>> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const q = input.q && likeSafe(input.q);
      const rows = await tx.conversation.findMany({
        where: {
          userId: ctx.user.id, activeLeafId: { not: null }, ...(input.folderId && { folderId: input.folderId }),
          ...(q && { OR: [{ title: { contains: q, mode: 'insensitive' } }, { messages: { some: { content: { contains: q, mode: 'insensitive' } } } }] }),
        },
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }], take: input.limit + 1, ...(input.cursor && { cursor: { id: input.cursor }, skip: 1 }),
      });
      const items = rows.slice(0, input.limit).map(summary);
      return { items, nextCursor: rows.length > input.limit ? items.at(-1)!.id : null };
    });
  }

  create(ctx: OrgContext, folderId: string | null): Promise<ConversationItem> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      if (folderId) await this.folder(tx, ctx, folderId);
      return summary(await tx.conversation.create({ data: { organizationId: ctx.org.id, userId: ctx.user.id, folderId, title: '', instructions: ctx.user.chatInstructions } }));
    });
  }

  detail(ctx: OrgContext, id: string): Promise<ConversationDetail> {
    return this.db.tenant(ctx.org.id, async (tx) => {
      const c = await this.own(tx, ctx, id);
      const messages = await tx.conversationMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' }, include: { attachments: { select: attachmentFields, orderBy: { createdAt: 'asc' } } } });
      const share = await tx.conversationShare.findUnique({ where: { conversationId: id } });
      return {
        ...summary(c), modelId: c.modelId, instructions: c.instructions, activeLeafId: c.activeLeafId,
        share: share && { access: share.access, createdAt: share.createdAt.toISOString() },
        messages: messages.map((m): ChatMessageItem => ({
          id: m.id, parentId: m.parentId, role: m.role, content: m.content, status: m.status, errorCode: m.errorCode as ErrorCode | null, modelName: m.modelName,
          credits: m.millicredits === null ? null : Number(m.millicredits) / MILLICREDITS, createdAt: m.createdAt.toISOString(),
          attachments: m.attachments.map(({ messageId: _, ...a }) => a),
        })),
      };
    });
  }

  async update(ctx: OrgContext, id: string, input: { title?: string; folderId?: string | null; modelId?: string; instructions?: string | null; activeLeafId?: string }) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      await this.own(tx, ctx, id);
      if (input.folderId) await this.folder(tx, ctx, input.folderId);
      if (input.modelId && !(await tx.aiModel.findFirst({ where: { id: input.modelId, isEnabled: true, removedAt: null } }))) throw new AppError(409, 'MODEL_UNAVAILABLE');
      if (input.activeLeafId && !(await tx.conversationMessage.findFirst({ where: { id: input.activeLeafId, conversationId: id } }))) throw new AppError(404, 'NOT_FOUND');
      await tx.conversation.update({ where: { id }, data: { ...input, ...(input.instructions === '' && { instructions: null }) } });
    });
  }

  async remove(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      const { count } = await tx.conversation.deleteMany({ where: { id, userId: ctx.user.id } });
      if (!count) throw new AppError(404, 'NOT_FOUND');
    });
  }

  folders(ctx: OrgContext) {
    return this.db.tenant(ctx.org.id, (tx) => tx.conversationFolder.findMany({ where: { userId: ctx.user.id }, orderBy: { name: 'asc' }, select: { id: true, name: true } }));
  }

  createFolder(ctx: OrgContext, name: string) {
    return this.db.tenant(ctx.org.id, (tx) => tx.conversationFolder.create({ data: { organizationId: ctx.org.id, userId: ctx.user.id, name }, select: { id: true, name: true } }));
  }

  async renameFolder(ctx: OrgContext, id: string, name: string) {
    await this.db.tenant(ctx.org.id, async (tx) => { await this.folder(tx, ctx, id); await tx.conversationFolder.update({ where: { id }, data: { name } }); });
  }

  /** The chats inside stay and return to the main list. */
  async removeFolder(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, async (tx) => { await this.folder(tx, ctx, id); await tx.conversationFolder.delete({ where: { id } }); });
  }

  async upload(ctx: OrgContext, name: string, bytes: Buffer): Promise<AttachmentItem> {
    const { kind, mimeType, ...content } = await readFile(name, bytes);
    return this.db.tenant(ctx.org.id, async (tx) => {
      const { messageId: _, ...item } = await tx.conversationAttachment.create({
        data: { organizationId: ctx.org.id, userId: ctx.user.id, kind, mimeType, name: name.slice(0, 200), size: bytes.length, ...content }, select: attachmentFields,
      });
      return item;
    });
  }

  async image(ctx: OrgContext, id: string) {
    const file = await this.db.tenant(ctx.org.id, (tx) => tx.conversationAttachment.findFirst({ where: { id, userId: ctx.user.id, kind: 'IMAGE' }, select: { mimeType: true, data: true } }));
    if (!file?.data) throw new AppError(404, 'NOT_FOUND');
    return { mimeType: file.mimeType, data: Buffer.from(file.data) };
  }

  async removeUpload(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, (tx) => tx.conversationAttachment.deleteMany({ where: { id, userId: ctx.user.id, messageId: null } }));
  }

  /** The branch on screen, as a file. */
  async export(ctx: OrgContext, id: string, format: 'md' | 'json') {
    const c = await this.detail(ctx, id);
    const messages = branch(c.messages, c.activeLeafId);
    if (format === 'json') {
      return { type: 'application/json', body: JSON.stringify({ title: c.title, exportedAt: new Date().toISOString(), instructions: c.instructions, messages: messages.map((m) => ({ role: m.role.toLowerCase(), content: m.content, model: m.modelName, attachments: m.attachments.map((a) => a.name), createdAt: m.createdAt })) }, null, 2) };
    }
    const parts = messages.map((m) => `## ${m.role === 'USER' ? ctx.user.name : (m.modelName ?? 'AI')}\n\n${m.attachments.map((a) => `*${a.name}*\n\n`).join('')}${m.content}`);
    return { type: 'text/markdown', body: `# ${c.title}\n\n${parts.join('\n\n')}\n` };
  }

  /** Sharing again replaces the old link and moves the snapshot to the current message. */
  async share(ctx: OrgContext, id: string, access: ShareAccess) {
    const token = randomToken();
    await this.db.tenant(ctx.org.id, async (tx) => {
      const c = await this.own(tx, ctx, id);
      if (!c.activeLeafId) throw new AppError(404, 'NOT_FOUND');
      await tx.conversationShare.deleteMany({ where: { conversationId: id } });
      await tx.conversationShare.create({ data: { organizationId: ctx.org.id, conversationId: id, leafId: c.activeLeafId, access, tokenHash: sha256(token) } });
      await this.audit.record(tx, ctx, 'chat.shared', ctx.org.id, { access });
    });
    // In the fragment, the token never reaches server logs or the Referer header.
    return { url: `${this.env.APP_URL}/share#${token}` };
  }

  async unshare(ctx: OrgContext, id: string) {
    await this.db.tenant(ctx.org.id, async (tx) => {
      await this.own(tx, ctx, id);
      const { count } = await tx.conversationShare.deleteMany({ where: { conversationId: id } });
      if (count) await this.audit.record(tx, ctx, 'chat.unshared', ctx.org.id);
    });
  }

  /** The visitor may not belong to any workspace, so this runs as the system and returns only what was shared. */
  async shared(ctx: RequestContext, token: string): Promise<SharedConversation> {
    const share = await this.db.system.conversationShare.findUnique({ where: { tokenHash: sha256(token) }, include: { conversation: { include: { organization: true } } } });
    if (!share || share.conversation.organization.deletedAt) throw new AppError(404, 'NOT_FOUND');
    if (share.access === 'WORKSPACE') {
      if (!ctx.user) throw new AppError(401, 'UNAUTHENTICATED');
      const member = await this.db.system.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: share.organizationId, userId: ctx.user.id } } });
      if (!member) throw new AppError(404, 'NOT_FOUND');
    }
    const all = await this.db.system.conversationMessage.findMany({ where: { conversationId: share.conversationId } });
    return {
      title: share.conversation.title,
      messages: branch(all, share.leafId).filter((m) => m.content).map((m) => ({ id: m.id, role: m.role, content: m.content, modelName: m.modelName })),
    };
  }

  private async own(tx: Tx, ctx: OrgContext, id: string) {
    const c = await tx.conversation.findFirst({ where: { id, userId: ctx.user.id } });
    if (!c) throw new AppError(404, 'NOT_FOUND');
    return c;
  }

  private async folder(tx: Tx, ctx: OrgContext, id: string) {
    if (!(await tx.conversationFolder.findFirst({ where: { id, userId: ctx.user.id } }))) throw new AppError(404, 'NOT_FOUND');
  }
}

function branch<M extends Pick<ConversationMessage, 'id' | 'parentId'>>(all: M[], leafId: string | null): M[] {
  const byId = new Map(all.map((m) => [m.id, m]));
  const path: M[] = [];
  for (let m = leafId ? byId.get(leafId) : undefined; m; m = m.parentId ? byId.get(m.parentId) : undefined) path.unshift(m);
  return path;
}
