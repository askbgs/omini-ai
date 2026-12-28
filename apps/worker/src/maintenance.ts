import { CreditsService, withTenant, type PrismaClient } from '@omniai/database';

const DAY = 86_400_000;

export async function runMaintenance(prisma: PrismaClient, now = new Date()) {
  const sessions = await prisma.session.deleteMany({ where: { OR: [{ expiresAt: { lt: now } }, { revokedAt: { lt: new Date(now.getTime() - 30 * DAY) } }] } });
  const tokens = await prisma.verificationToken.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - DAY) } } });

  // Uploads that were never sent.
  const uploads = await prisma.conversationAttachment.deleteMany({ where: { messageId: null, createdAt: { lt: new Date(now.getTime() - DAY) } } });
  // Chats whose first message was refused.
  await prisma.conversation.deleteMany({ where: { activeLeafId: null, createdAt: { lt: new Date(now.getTime() - DAY) } } });
  // Replies whose process died: a live one saves every few seconds.
  const replies = await prisma.conversationMessage.updateMany({
    where: { status: 'STREAMING', updatedAt: { lt: new Date(now.getTime() - 10 * 60_000) } }, data: { status: 'FAILED', errorCode: 'AI_UNAVAILABLE' },
  });

  // Holds whose job died without settling: give the credits back.
  const credits = new CreditsService();
  const stale = await prisma.creditReservation.findMany({ where: { status: 'HELD', expiresAt: { lt: now } }, take: 500, select: { id: true, organizationId: true } });
  for (const hold of stale) await withTenant(prisma, hold.organizationId, (tx) => credits.release(tx, hold.organizationId, hold.id));

  return { sessions: sessions.count, tokens: tokens.count, reservations: stale.length, uploads: uploads.count, replies: replies.count };
}
