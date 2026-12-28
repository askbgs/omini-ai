import type { CreditTransactionType } from './generated/client.js';
import type { Tx } from './index.js';

const MILLICREDITS = 1000;

export class InsufficientCreditsError extends Error {
  override readonly name = 'InsufficientCreditsError';
}

type Wallet = { id: string; balance: bigint; reserved: bigint; plan_balance: bigint };
const least = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * The only code that changes a wallet. All amounts are integer millicredits.
 *
 * Paid work: reserve() first, then settle() with the measured cost, or release() if it failed.
 * Every call takes an idempotency key, and repeating a call changes nothing, so a retried
 * job cannot be charged twice. Pass a tenant transaction: RLS then guards the wallet too.
 */
export class CreditsService {
  async balance(tx: Tx, organizationId: string) {
    const wallet = await tx.creditWallet.findUnique({ where: { organizationId } });
    if (!wallet) return null;
    const toCredits = (m: bigint) => Number(m) / MILLICREDITS;
    return { balance: toCredits(wallet.balance), reserved: toCredits(wallet.reserved), available: toCredits(wallet.balance - wallet.reserved), plan: toCredits(wallet.planBalance) };
  }

  async grant(tx: Tx, organizationId: string, amount: bigint, type: CreditTransactionType, idempotencyKey: string, options: { /** Ends with the month of the plan. */ plan?: boolean; metadata?: Record<string, string> } = {}): Promise<boolean> {
    if (amount <= 0n) throw new Error('grant amount must be positive');
    const wallet = await this.lock(tx, organizationId);
    const existing = await tx.creditTransaction.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } } });
    if (existing) return false;
    const balance = wallet.balance + amount;
    await tx.creditWallet.update({ where: { id: wallet.id }, data: { balance, ...(options.plan && { planBalance: wallet.plan_balance + amount }) } });
    await tx.creditTransaction.create({ data: { organizationId, walletId: wallet.id, type, amount, balanceAfter: balance, idempotencyKey, metadata: options.metadata ?? {} } });
    return true;
  }

  /**
   * Takes credits back: unused ones of a finished month, a refund, or a correction. Never more than is free, so work in progress
   * can still be paid. Returns what was really taken.
   */
  async take(tx: Tx, organizationId: string, wanted: bigint | 'PLAN', type: CreditTransactionType, idempotencyKey: string, metadata: Record<string, string> = {}): Promise<bigint> {
    const wallet = await this.lock(tx, organizationId);
    if (await tx.creditTransaction.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } } })) return 0n;
    const amount = least(wanted === 'PLAN' ? wallet.plan_balance : wanted, wallet.balance - wallet.reserved);
    if (amount <= 0n) return 0n;
    const balance = wallet.balance - amount;
    await tx.creditWallet.update({ where: { id: wallet.id }, data: { balance, planBalance: wallet.plan_balance > amount ? wallet.plan_balance - amount : 0n } });
    await tx.creditTransaction.create({ data: { organizationId, walletId: wallet.id, type, amount: -amount, balanceAfter: balance, idempotencyKey, metadata } });
    return amount;
  }

  /** What is left of the plan's credits now belongs to the customer for good. For a change of plan in the middle of a month. */
  async keepPlanCredits(tx: Tx, organizationId: string) {
    const wallet = await this.lock(tx, organizationId);
    await tx.creditWallet.update({ where: { id: wallet.id }, data: { planBalance: 0n } });
  }

  async reserve(tx: Tx, organizationId: string, input: { amount: bigint; module: string; idempotencyKey: string; ttlMs?: number }) {
    if (input.amount <= 0n) throw new Error('reservation amount must be positive');
    const wallet = await this.lock(tx, organizationId);
    const existing = await tx.creditReservation.findUnique({
      where: { organizationId_idempotencyKey: { organizationId, idempotencyKey: input.idempotencyKey } },
    });
    if (existing) return existing;
    if (wallet.balance - wallet.reserved < input.amount) throw new InsufficientCreditsError('not enough credits');
    await tx.creditWallet.update({ where: { id: wallet.id }, data: { reserved: wallet.reserved + input.amount } });
    return tx.creditReservation.create({
      data: {
        organizationId, walletId: wallet.id, amount: input.amount, module: input.module, idempotencyKey: input.idempotencyKey,
        expiresAt: new Date(Date.now() + (input.ttlMs ?? 3_600_000)),
      },
    });
  }

  /**
   * Charges the measured cost and frees the rest of the hold. If the cost ran past the hold, the
   * extra is taken only from credits that are free; any shortfall is recorded, never made a debt.
   */
  async settle(tx: Tx, organizationId: string, reservationId: string, actual: bigint) {
    if (actual < 0n) throw new Error('settlement cannot be negative');
    const wallet = await this.lock(tx, organizationId);
    const hold = await tx.creditReservation.findUniqueOrThrow({ where: { id: reservationId } });
    if (hold.status !== 'HELD') return hold;
    const chargeable = wallet.balance - wallet.reserved + hold.amount;
    const charged = actual > chargeable ? chargeable : actual;
    const balance = wallet.balance - charged;
    await tx.creditWallet.update({ where: { id: wallet.id }, data: { balance, reserved: wallet.reserved - hold.amount, planBalance: wallet.plan_balance > charged ? wallet.plan_balance - charged : 0n } }); // the plan's credits go first
    await tx.creditTransaction.create({
      data: {
        organizationId, walletId: wallet.id, reservationId, type: 'USAGE_SETTLEMENT', amount: -charged, balanceAfter: balance,
        module: hold.module, idempotencyKey: `settle:${reservationId}`,
        metadata: { reserved: hold.amount.toString(), ...(actual > charged && { shortfall: (actual - charged).toString() }) },
      },
    });
    return tx.creditReservation.update({ where: { id: reservationId }, data: { status: 'SETTLED', closedAt: new Date() } });
  }

  async release(tx: Tx, organizationId: string, reservationId: string) {
    const wallet = await this.lock(tx, organizationId);
    const hold = await tx.creditReservation.findUniqueOrThrow({ where: { id: reservationId } });
    if (hold.status !== 'HELD') return hold;
    await tx.creditWallet.update({ where: { id: wallet.id }, data: { reserved: wallet.reserved - hold.amount } });
    return tx.creditReservation.update({ where: { id: reservationId }, data: { status: 'RELEASED', closedAt: new Date() } });
  }

  /** Row lock: concurrent operations on one wallet run one after another. */
  private async lock(tx: Tx, organizationId: string): Promise<Wallet> {
    const [wallet] = await tx.$queryRaw<Wallet[]>`SELECT id, balance, reserved, plan_balance FROM credit_wallets WHERE organization_id = ${organizationId}::uuid FOR UPDATE`;
    if (!wallet) throw new Error(`no wallet for organization ${organizationId}`);
    return wallet;
  }
}
