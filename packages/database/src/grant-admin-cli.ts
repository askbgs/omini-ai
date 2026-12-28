/** Makes an existing, confirmed account a platform administrator: pnpm admin:grant you@example.com */
import { createPrisma } from './index.js';

const email = process.argv.slice(2).find((a) => a !== '--')?.trim().toLowerCase();
const url = process.env.DATABASE_URL;
if (!email || !url) {
  console.error(!email ? 'Usage: pnpm admin:grant <email>' : 'DATABASE_URL is not set');
  process.exit(1);
}
const prisma = createPrisma(url, 1);
const user = await prisma.user.findUnique({ where: { email } });
if (!user) {
  console.error(`No account uses ${email}. Sign up first.`);
  process.exitCode = 1;
} else {
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { platformRole: 'ADMIN' } }),
    prisma.auditLog.create({ data: { action: 'admin.role_granted', actorName: 'command line', metadata: { email } } }),
  ]);
  if (!user.emailVerifiedAt) console.warn('Note: this address has not been confirmed.');
  console.log(`${email} is now a platform administrator.`);
}
await prisma.$disconnect();
