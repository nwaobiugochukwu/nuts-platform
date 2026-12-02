import { ConflictException } from '@nestjs/common';
import { PrismaService } from '@api/infrastructure/database/prisma.service';

/**
 * A vendor with order lines, ledger rows or money in its wallet carries history that must be
 * kept, so it can be deactivated but never deleted. Order lines and ledger rows are also
 * protected by RESTRICT foreign keys; this check gives a clear message first and also covers a
 * wallet balance that has no ledger rows.
 */
export async function assertVendorHasNoHistory(
  prisma: PrismaService,
  vendorId: string,
  alternative: string,
): Promise<void> {
  const [orderLines, ledgerRows, wallet] = await Promise.all([
    prisma.orderItem.count({ where: { vendorId } }),
    prisma.walletTransaction.count({
      where: { vendorWallet: { vendorId } },
    }),
    prisma.vendorWallet.findUnique({
      where: { vendorId },
      select: { balance: true, pendingBalance: true, lifetimeEarnings: true },
    }),
  ]);

  const hasMoney =
    !!wallet &&
    (!wallet.balance.isZero() ||
      !wallet.pendingBalance.isZero() ||
      !wallet.lifetimeEarnings.isZero());

  if (orderLines === 0 && ledgerRows === 0 && !hasMoney) return;

  const reasons = [
    orderLines > 0 ? `${orderLines} order line(s)` : null,
    ledgerRows > 0 ? `${ledgerRows} wallet transaction(s)` : null,
    hasMoney ? 'a wallet balance' : null,
  ].filter(Boolean);
  throw new ConflictException(
    `This vendor has ${reasons.join(', ')}, and order and payment history must be kept, so it cannot be deleted. ${alternative}`,
  );
}
