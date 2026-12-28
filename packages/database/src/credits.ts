import type { CreditTransactionType } from './generated/client.js';
import type { Tx } from './index.js';

const MILLICREDITS = 1000;

export class InsufficientCreditsError extends Error {
  override readonly name = 'InsufficientCreditsError';
}

type Wallet = { id: string; balance: bigint; reserved: bigint };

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
    return { balance: toCredits(wallet.balance), reserved: toCredits(wallet.reserved), available: toCredits(wallet.balance - wallet.reserved) };
  }

  async grant(tx: Tx, organizationId: string, amount: bigint, type: CreditTransactionType, idempotencyKey: string): Promise<boolean> {
    if (amount <= 0n) throw new Error('grant amount must be positive');
    const wallet = await this.lock(tx, organizationId);
    const existing = await tx.creditTransaction.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } } });
    if (existing) return false;
    const balance = wallet.balance + amount;
    await tx.creditWallet.update({ where: { id: wallet.id }, data: { balance } });
    await tx.creditTransaction.create({ data: { organizationId, walletId: wallet.id, type, amount, balanceAfter: balance, idempotencyKey } });
    return true;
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
    await tx.creditWallet.update({ where: { id: wallet.id }, data: { balance, reserved: wallet.reserved - hold.amount } });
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
    const [wallet] = await tx.$queryRaw<Wallet[]>`SELECT id, balance, reserved FROM credit_wallets WHERE organization_id = ${organizationId}::uuid FOR UPDATE`;
    if (!wallet) throw new Error(`no wallet for organization ${organizationId}`);
    return wallet;
  }
}
