import { CreditsService, Prisma, withTenant, type PrismaClient } from '@omniai/database';
import { VISITOR_DAYS } from '@omniai/shared';
import type { KnowledgeJob } from '@omniai/shared/server';
import type { Queue } from 'bullmq';

const DAY = 86_400_000;

export async function runMaintenance(prisma: PrismaClient, knowledge?: Pick<Queue<KnowledgeJob>, 'add'>, now = new Date()) {
  const sessions = await prisma.session.deleteMany({ where: { OR: [{ expiresAt: { lt: now } }, { revokedAt: { lt: new Date(now.getTime() - 30 * DAY) } }] } });
  const tokens = await prisma.verificationToken.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - DAY) } } });

  await prisma.formerAccount.deleteMany({ where: { deletedAt: { lt: new Date(now.getTime() - 365 * DAY) } } });

  // Uploads that were never sent.
  const uploads = await prisma.conversationAttachment.deleteMany({ where: { messageId: null, createdAt: { lt: new Date(now.getTime() - DAY) } } });
  // Chats whose first message was refused.
  await prisma.conversation.deleteMany({ where: { activeLeafId: null, createdAt: { lt: new Date(now.getTime() - DAY) } } });
  // Replies whose process died: a live one saves every few seconds.
  const replies = await prisma.conversationMessage.updateMany({
    where: { status: 'STREAMING', updatedAt: { lt: new Date(now.getTime() - 10 * 60_000) } }, data: { status: 'FAILED', errorCode: 'AI_UNAVAILABLE' },
  });

  // Agent runs whose process died, and approvals nobody answered for a week.
  const runs = await prisma.agentExecution.updateMany({
    where: { status: 'RUNNING', updatedAt: { lt: new Date(now.getTime() - 20 * 60_000) } }, data: { status: 'FAILED', errorCode: 'INTERNAL', state: Prisma.DbNull },
  });
  const expired = { status: 'WAITING_APPROVAL' as const, updatedAt: { lt: new Date(now.getTime() - 7 * DAY) } };
  await prisma.agentExecutionStep.updateMany({ where: { status: 'WAITING_APPROVAL', execution: expired }, data: { status: 'DENIED' } });
  await prisma.agentExecution.updateMany({ where: expired, data: { status: 'STOPPED', state: Prisma.DbNull } });
  // Documents whose job was lost, for example because Redis was down when they were uploaded.
  const lost = await prisma.knowledgeDocument.findMany({
    where: { status: { in: ['QUEUED', 'PROCESSING'] }, updatedAt: { lt: new Date(now.getTime() - 30 * 60_000) } }, take: 200, select: { id: true, organizationId: true, revision: true },
  });
  for (const d of lost) await knowledge?.add('index', { documentId: d.id, organizationId: d.organizationId, revision: d.revision, requestId: 'maintenance' }, { jobId: `${d.id}-${d.revision}` });

  // What strangers wrote to a shared agent is not kept for ever. The privacy page names the same time.
  await prisma.visitorChat.deleteMany({ where: { lastMessageAt: { lt: new Date(now.getTime() - VISITOR_DAYS * DAY) } } });

  // Solved errors after a month, forgotten ones after three. Finished incidents after half a year.
  const past = (days: number) => ({ lt: new Date(now.getTime() - days * DAY) });
  await prisma.errorGroup.deleteMany({ where: { OR: [{ resolvedAt: past(30) }, { lastSeen: past(90) }] } });
  await prisma.incident.deleteMany({ where: { closedAt: past(180) } });

  // Holds whose job died without settling: give the credits back.
  const credits = new CreditsService();
  const stale = await prisma.creditReservation.findMany({ where: { status: 'HELD', expiresAt: { lt: now } }, take: 500, select: { id: true, organizationId: true } });
  for (const hold of stale) await withTenant(prisma, hold.organizationId, (tx) => credits.release(tx, hold.organizationId, hold.id));

  return { sessions: sessions.count, tokens: tokens.count, reservations: stale.length, uploads: uploads.count, replies: replies.count, runs: runs.count, documents: lost.length };
}
