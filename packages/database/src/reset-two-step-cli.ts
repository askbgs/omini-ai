/** For an administrator who has lost the phone and the recovery codes: pnpm admin:reset-two-step you@example.com */
import { createPrisma } from './index.js';

const email = process.argv.slice(2).find((a) => a !== '--')?.trim().toLowerCase();
const url = process.env.DATABASE_URL;
if (!email || !url) {
  console.error(!email ? 'Usage: pnpm admin:reset-two-step <email>' : 'DATABASE_URL is not set');
  process.exit(1);
}
const prisma = createPrisma(url, 1);
const user = await prisma.user.findUnique({ where: { email } });
if (!user) {
  console.error(`No account uses ${email}.`);
  process.exitCode = 1;
} else {
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { totpSecret: null, totpPending: null, totpEnabledAt: null, totpLastStep: 0 } }),
    prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
    prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    prisma.auditLog.create({ data: { action: 'admin.two_step_reset', actorName: 'command line', metadata: { email } } }),
  ]);
  console.log(`${email} now logs in with the password only. All devices were logged out.`);
}
await prisma.$disconnect();
