import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  OrderStatus,
  Prisma,
  WalletTransactionReason,
  WalletTransactionType,
} from '@prisma/client';

import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';

import { buildPaginationMeta } from '@api/common/utils/pagination-meta.util';
import { VENDOR_COMMISSION_RATE } from '@api/common/constants/commission.constants';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import {
  computeVendorEarnings,
  loadVendorFundedDiscounts,
} from '@api/modules/discounts/utils/discount-funding.util';

/** Wallets hold one currency today (the same default as payments). */
const WALLET_CURRENCY = 'ngn';

const WALLET_BALANCES = {
  balance: true,
  pendingBalance: true,
  lifetimeEarnings: true,
} as const;

export interface VendorLedgerOptions {
  /** False writes no event (used only by the reconcile tool). Default true. */
  announce?: boolean;
}

export interface ReconcileResult {
  credited: number;
  settled: number;
  reversed: number;
  skipped: number;
  /** Orders that could not be repaired automatically, with the reason. */
  problems: string[];
}

@Injectable()
export class WalletService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunnerService,
  ) {}

  /**
   * User wallets are expected to be created during user registration.
   *
   * Reads should therefore NOT create data as a side effect.
   */
  async getUserWallet(userId: string) {
    const wallet = await this.prisma.userWallet.findUnique({
      where: {
        userId,
      },
    });

    if (!wallet) {
      throw new NotFoundException('User wallet not found');
    }

    return wallet;
  }

  /**
   * Vendor wallets should also be created during vendor onboarding.
   *
   * This method is intentionally read-only.
   */
  async getVendorWallet(vendorId: string) {
    const wallet = await this.prisma.vendorWallet.findUnique({
      where: {
        vendorId,
      },
    });

    if (!wallet) {
      throw new NotFoundException('Vendor wallet not found');
    }

    return wallet;
  }

  async creditUserWallet(
    userId: string,
    amount: Prisma.Decimal,
    reason: WalletTransactionReason,
    referenceId?: string,
  ): Promise<void> {
    this.assertPositiveAmount(amount);

    await this.transactions.run(
      async ({ tx }) => {
        const wallet = await tx.userWallet.findUnique({
          where: {
            userId,
          },
          select: {
            id: true,
          },
        });

        if (!wallet) {
          throw new NotFoundException('User wallet not found');
        }

        /**
         * Atomic increment prevents a lost-update race.
         */
        await tx.userWallet.update({
          where: {
            userId,
          },
          data: {
            balance: {
              increment: amount,
            },
          },
        });

        await tx.walletTransaction.create({
          data: {
            amount,
            type: WalletTransactionType.CREDIT,
            reason,
            referenceId,
            userWalletId: wallet.id,
          },
        });
      },
      { name: 'wallet.credit-user' },
    );
  }

  async debitUserWallet(
    userId: string,
    amount: Prisma.Decimal,
    reason: WalletTransactionReason,
    referenceId?: string,
  ): Promise<void> {
    this.assertPositiveAmount(amount);

    await this.transactions.run(
      async ({ tx }) => {
        const wallet = await tx.userWallet.findUnique({
          where: {
            userId,
          },
          select: {
            id: true,
          },
        });

        if (!wallet) {
          throw new NotFoundException('User wallet not found');
        }

        /**
         * IMPORTANT:
         *
         * Do not:
         *
         * 1. read balance
         * 2. check balance
         * 3. decrement
         *
         * Two requests could both read the same balance.
         *
         * Instead, the database performs:
         *
         * balance >= amount
         * AND
         * balance = balance - amount
         *
         * as one update.
         */
        const result = await tx.userWallet.updateMany({
          where: {
            userId,
            balance: {
              gte: amount,
            },
          },
          data: {
            balance: {
              decrement: amount,
            },
          },
        });

        if (result.count !== 1) {
          throw new BadRequestException('Insufficient wallet balance');
        }

        await tx.walletTransaction.create({
          data: {
            amount,
            type: WalletTransactionType.DEBIT,
            reason,
            referenceId,
            userWalletId: wallet.id,
          },
        });
      },
      { name: 'wallet.debit-user' },
    );
  }

  /**
   * Credits a vendor's pending earnings for a paid order (`SALE` ledger entry).
   *
   * The ledger row is written first: the database allows one `SALE` per vendor wallet per order, so a
   * repeat of the same credit fails on the row (a unique violation, see `isLedgerAlreadyApplied`)
   * before any balance moves. The wallet row is created when the vendor has none yet. A
   * `wallet.credited` event is written to the outbox in the same transaction.
   */
  async creditVendorPending(
    vendorId: string,
    amount: Prisma.Decimal,
    referenceId: string,
    tx?: Prisma.TransactionClient,
    options: VendorLedgerOptions = {},
  ): Promise<void> {
    this.assertPositiveAmount(amount);

    // Joins the caller's transaction when given one, so the wallet change commits or rolls back with it.
    await this.transactions.run(
      async (ctx) => {
        const client = ctx.tx;
        const wallet = await this.ensureVendorWallet(client, vendorId);

        await client.walletTransaction.create({
          data: {
            amount,
            type: WalletTransactionType.CREDIT,
            reason: WalletTransactionReason.SALE,
            referenceId,
            vendorWalletId: wallet.id,
          },
        });

        const after = await client.vendorWallet.update({
          where: { vendorId },
          data: {
            pendingBalance: { increment: amount },
            lifetimeEarnings: { increment: amount },
          },
          select: WALLET_BALANCES,
        });

        if (options.announce === false) return;
        await ctx.publish({
          type: DomainEvents.WALLET_CREDITED,
          aggregate: { type: 'wallet', id: wallet.id },
          actor: { type: 'system' },
          payload: this.ledgerPayload(
            wallet.id,
            vendorId,
            amount,
            WalletTransactionReason.SALE,
            referenceId,
            after,
          ),
        });
      },
      { name: 'wallet.credit-vendor-pending', parent: tx },
    );
  }

  /**
   * Settles a vendor's earnings for a delivered order: pending to available (`COMMISSION` ledger
   * entry). Writes `wallet.credited` and `vendor.earnings_available` in the same transaction.
   */
  async settleVendorEarning(
    vendorId: string,
    amount: Prisma.Decimal,
    referenceId: string,
    tx?: Prisma.TransactionClient,
    options: VendorLedgerOptions = {},
  ): Promise<void> {
    this.assertPositiveAmount(amount);

    await this.transactions.run(
      async (ctx) => {
        const client = ctx.tx;
        const wallet = await this.ensureVendorWallet(client, vendorId);

        // Ledger row first, so a repeat fails on the once-only guard before the balance check below.
        await client.walletTransaction.create({
          data: {
            amount,
            type: WalletTransactionType.CREDIT,
            reason: WalletTransactionReason.COMMISSION,
            referenceId,
            vendorWalletId: wallet.id,
          },
        });

        /**
         * Transfer pendingBalance -> balance. The condition prevents pendingBalance from becoming
         * negative; if it fails the ledger row above rolls back with the transaction.
         */
        const result = await client.vendorWallet.updateMany({
          where: { vendorId, pendingBalance: { gte: amount } },
          data: {
            pendingBalance: { decrement: amount },
            balance: { increment: amount },
          },
        });

        if (result.count !== 1) {
          throw new BadRequestException('Insufficient pending balance');
        }

        if (options.announce === false) return;
        const after = await client.vendorWallet.findUniqueOrThrow({
          where: { vendorId },
          select: WALLET_BALANCES,
        });
        await ctx.publish({
          type: DomainEvents.WALLET_CREDITED,
          aggregate: { type: 'wallet', id: wallet.id },
          actor: { type: 'system' },
          payload: this.ledgerPayload(
            wallet.id,
            vendorId,
            amount,
            WalletTransactionReason.COMMISSION,
            referenceId,
            after,
          ),
        });
        await ctx.publish({
          type: DomainEvents.VENDOR_EARNINGS_AVAILABLE,
          aggregate: { type: 'vendor', id: vendorId },
          actor: { type: 'system' },
          payload: {
            walletId: wallet.id,
            vendorId,
            amount: amount.toFixed(2),
            currency: WALLET_CURRENCY,
            orderId: referenceId,
            balanceAfter: after.balance.toFixed(2),
            pendingBalanceAfter: after.pendingBalance.toFixed(2),
          },
        });
      },
      { name: 'wallet.settle-vendor-earning', parent: tx },
    );
  }

  /**
   * Reverses a vendor's pending earnings for a refunded order (`REFUND` ledger entry). Writes
   * `wallet.debited` in the same transaction.
   */
  async debitVendorPending(
    vendorId: string,
    amount: Prisma.Decimal,
    referenceId: string,
    tx?: Prisma.TransactionClient,
    options: VendorLedgerOptions = {},
  ): Promise<void> {
    this.assertPositiveAmount(amount);

    await this.transactions.run(
      async (ctx) => {
        const client = ctx.tx;
        const wallet = await this.ensureVendorWallet(client, vendorId);

        await client.walletTransaction.create({
          data: {
            amount,
            type: WalletTransactionType.DEBIT,
            reason: WalletTransactionReason.REFUND,
            referenceId,
            vendorWalletId: wallet.id,
          },
        });

        // The condition is the guard: a reversal larger than the pending balance must fail, not
        // write a ledger entry for money that never moved (the row above rolls back).
        const result = await client.vendorWallet.updateMany({
          where: { vendorId, pendingBalance: { gte: amount } },
          data: {
            pendingBalance: { decrement: amount },
            lifetimeEarnings: { decrement: amount },
          },
        });

        if (result.count !== 1) {
          throw new BadRequestException(
            'Insufficient pending balance for reversal',
          );
        }

        if (options.announce === false) return;
        const after = await client.vendorWallet.findUniqueOrThrow({
          where: { vendorId },
          select: WALLET_BALANCES,
        });
        await ctx.publish({
          type: DomainEvents.WALLET_DEBITED,
          aggregate: { type: 'wallet', id: wallet.id },
          actor: { type: 'system' },
          payload: this.ledgerPayload(
            wallet.id,
            vendorId,
            amount,
            WalletTransactionReason.REFUND,
            referenceId,
            after,
          ),
        });
      },
      { name: 'wallet.debit-vendor-pending', parent: tx },
    );
  }

  /**
   * What the ledger recorded as the vendor's CREDIT entry of one reason for an order, per vendor
   * (SALE: credited to pending at payment; COMMISSION: settled to available at delivery).
   */
  async loadOrderLedgerAmounts(
    orderId: string,
    reason: WalletTransactionReason,
  ): Promise<Map<string, Prisma.Decimal>> {
    const rows = await this.prisma.walletTransaction.findMany({
      where: {
        referenceId: orderId,
        type: WalletTransactionType.CREDIT,
        reason,
        vendorWalletId: { not: null },
      },
      select: { amount: true, vendorWallet: { select: { vendorId: true } } },
    });
    const amounts = new Map<string, Prisma.Decimal>();
    for (const row of rows) {
      const vendorId = row.vendorWallet?.vendorId;
      if (!vendorId) continue;
      amounts.set(
        vendorId,
        (amounts.get(vendorId) ?? new Prisma.Decimal(0)).add(row.amount),
      );
    }
    return amounts;
  }

  /**
   * True when a ledger write failed because the same entry already exists (the once-only guard):
   * the money was already applied, so a repeat is a success, not an error.
   */
  isLedgerAlreadyApplied(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }

  /**
   * Admin and script use only (never on a route). Rebuilds the ledger entries a vendor is missing
   * from their paid and delivered orders: a missing `SALE` credit, a missing `COMMISSION`
   * settlement for a delivered order, and a missing `REFUND` reversal for a refunded order whose
   * earnings are still pending. Every entry goes through the normal ledger methods (and their
   * once-only guards), with Decimal arithmetic, so running it twice changes nothing the second
   * time. It never writes a balance directly. It announces nothing: no event, no vendor notice.
   */
  async reconcileVendorWallet(vendorId: string): Promise<ReconcileResult> {
    const result: ReconcileResult = {
      credited: 0,
      settled: 0,
      reversed: 0,
      skipped: 0,
      problems: [],
    };

    const orders = await this.prisma.order.findMany({
      where: {
        orderItems: { some: { vendorId } },
        status: {
          in: [
            OrderStatus.PROCESSING,
            OrderStatus.SHIPPED,
            OrderStatus.DELIVERED,
            OrderStatus.REFUNDED,
          ],
        },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        status: true,
        orderItems: {
          select: { vendorId: true, quantity: true, unitPrice: true },
        },
      },
    });
    if (orders.length === 0) return result;

    const wallet = await this.ensureVendorWallet(this.prisma, vendorId);
    const existing = await this.prisma.walletTransaction.findMany({
      where: {
        vendorWalletId: wallet.id,
        reason: {
          in: [
            WalletTransactionReason.SALE,
            WalletTransactionReason.COMMISSION,
            WalletTransactionReason.REFUND,
          ],
        },
        referenceId: { not: null },
      },
      select: { reason: true, referenceId: true },
    });
    const has = (reason: WalletTransactionReason, orderId: string) =>
      existing.some((e) => e.reason === reason && e.referenceId === orderId);

    for (const order of orders) {
      const hasSale = has(WalletTransactionReason.SALE, order.id);
      const hasSettled = has(WalletTransactionReason.COMMISSION, order.id);
      const hasRefund = has(WalletTransactionReason.REFUND, order.id);
      try {
        if (order.status === OrderStatus.REFUNDED) {
          if (!hasSale || hasRefund) {
            result.skipped += 1;
          } else if (hasSettled) {
            result.problems.push(
              `Order ${order.id} is refunded but its earnings were already settled to the available balance; needs a manual adjustment.`,
            );
          } else {
            const earning = await this.expectedEarning(order, vendorId);
            const credited = await this.creditedAmount(
              wallet.id,
              order.id,
              WalletTransactionReason.SALE,
            );
            await this.debitVendorPending(
              vendorId,
              credited ?? earning,
              order.id,
              undefined,
              { announce: false },
            );
            result.reversed += 1;
          }
          continue;
        }

        const earning = await this.expectedEarning(order, vendorId);
        let touched = false;
        if (!hasSale && earning.gt(0)) {
          await this.creditVendorPending(
            vendorId,
            earning,
            order.id,
            undefined,
            { announce: false },
          );
          result.credited += 1;
          touched = true;
        }
        if (order.status === OrderStatus.DELIVERED && !hasSettled) {
          const credited = await this.creditedAmount(
            wallet.id,
            order.id,
            WalletTransactionReason.SALE,
          );
          const amount = credited ?? earning;
          if (amount.gt(0)) {
            await this.settleVendorEarning(
              vendorId,
              amount,
              order.id,
              undefined,
              { announce: false },
            );
            result.settled += 1;
            touched = true;
          }
        }
        if (!touched) result.skipped += 1;
      } catch (error) {
        if (this.isLedgerAlreadyApplied(error)) {
          result.skipped += 1;
        } else {
          result.problems.push(
            `Order ${order.id}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
    return result;
  }

  /** What the vendor should earn from one order: (gross - vendor-funded discount) x rate, in Decimal. */
  private async expectedEarning(
    order: {
      id: string;
      orderItems: Array<{
        vendorId: string;
        quantity: number;
        unitPrice: Prisma.Decimal;
      }>;
    },
    vendorId: string,
  ): Promise<Prisma.Decimal> {
    const earnings = computeVendorEarnings(
      order.orderItems,
      VENDOR_COMMISSION_RATE,
      await loadVendorFundedDiscounts(this.prisma, order.id),
    );
    return earnings.get(vendorId) ?? new Prisma.Decimal(0);
  }

  /** The amount an existing ledger entry recorded for this order, or null when there is none. */
  private async creditedAmount(
    walletId: string,
    orderId: string,
    reason: WalletTransactionReason,
  ): Promise<Prisma.Decimal | null> {
    const row = await this.prisma.walletTransaction.findFirst({
      where: { vendorWalletId: walletId, referenceId: orderId, reason },
      select: { amount: true },
    });
    return row?.amount ?? null;
  }

  async getUserWalletWithTransactions(userId: string, limit = 20) {
    const wallet = await this.prisma.userWallet.findUnique({
      where: {
        userId,
      },
      select: {
        id: true,
        balance: true,
        createdAt: true,
        updatedAt: true,

        transactions: {
          orderBy: {
            createdAt: 'desc',
          },
          take: limit,
          select: {
            id: true,
            amount: true,
            type: true,
            reason: true,
            referenceId: true,
            createdAt: true,
          },
        },
      },
    });

    if (!wallet) {
      throw new NotFoundException('User wallet not found');
    }

    return {
      id: wallet.id,
      balance: Number(wallet.balance),
      createdAt: wallet.createdAt,
      updatedAt: wallet.updatedAt,

      transactions: wallet.transactions.map((transaction) =>
        this.toTransactionResponse(transaction),
      ),
    };
  }

  /**
   * Read-only. Returns the stored wallet and its latest entries, or zeros for a vendor whose wallet
   * has not been created yet (the ledger consumer creates it on the first earning). A GET never
   * writes: balances are only ever moved by ledger entries, and a drifted wallet is repaired with
   * `reconcileVendorWallet`, not by a read.
   */
  async getVendorWalletWithTransactions(vendorId: string, limit = 20) {
    const wallet = await this.prisma.vendorWallet.findUnique({
      where: { vendorId },
      select: {
        id: true,
        balance: true,
        pendingBalance: true,
        lifetimeEarnings: true,
        createdAt: true,
        updatedAt: true,

        transactions: {
          orderBy: { createdAt: 'desc' },
          take: limit,
          select: {
            id: true,
            amount: true,
            type: true,
            reason: true,
            referenceId: true,
            createdAt: true,
          },
        },
      },
    });

    if (!wallet) {
      const now = new Date();
      return {
        id: '',
        balance: 0,
        pendingBalance: 0,
        lifetimeEarnings: 0,
        createdAt: now,
        updatedAt: now,
        transactions: [],
      };
    }

    return {
      id: wallet.id,
      // The response contract is a JSON number; the stored value is an exact Decimal.
      balance: wallet.balance.toNumber(),
      pendingBalance: wallet.pendingBalance.toNumber(),
      lifetimeEarnings: wallet.lifetimeEarnings.toNumber(),
      createdAt: wallet.createdAt,
      updatedAt: wallet.updatedAt,

      transactions: wallet.transactions.map((transaction) =>
        this.toTransactionResponse(transaction),
      ),
    };
  }

  async getUserWalletTransactionsPaginated(
    userId: string,
    page: number,
    limit: number,
  ) {
    const wallet = await this.prisma.userWallet.findUnique({
      where: {
        userId,
      },
      select: {
        id: true,
      },
    });

    if (!wallet) {
      throw new NotFoundException('User wallet not found');
    }

    const skip = (page - 1) * limit;

    /**
     * Both queries use the same indexed:
     *
     * @@index([userWalletId, createdAt])
     *
     * so this pagination query is appropriate for the current model.
     */
    const [transactions, total] = await Promise.all([
      this.prisma.walletTransaction.findMany({
        where: {
          userWalletId: wallet.id,
        },
        orderBy: {
          createdAt: 'desc',
        },
        skip,
        take: limit,
        select: {
          id: true,
          amount: true,
          type: true,
          reason: true,
          referenceId: true,
          createdAt: true,
        },
      }),

      this.prisma.walletTransaction.count({
        where: {
          userWalletId: wallet.id,
        },
      }),
    ]);

    return {
      data: transactions.map((transaction) =>
        this.toTransactionResponse(transaction),
      ),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  async getVendorWalletTransactionsPaginated(
    vendorId: string,
    page: number,
    limit: number,
  ) {
    const wallet = await this.prisma.vendorWallet.findUnique({
      where: {
        vendorId,
      },
      select: {
        id: true,
      },
    });

    if (!wallet) {
      throw new NotFoundException('Vendor wallet not found');
    }

    const skip = (page - 1) * limit;

    const [transactions, total] = await Promise.all([
      this.prisma.walletTransaction.findMany({
        where: {
          vendorWalletId: wallet.id,
        },
        orderBy: {
          createdAt: 'desc',
        },
        skip,
        take: limit,
        select: {
          id: true,
          amount: true,
          type: true,
          reason: true,
          referenceId: true,
          createdAt: true,
        },
      }),

      this.prisma.walletTransaction.count({
        where: {
          vendorWalletId: wallet.id,
        },
      }),
    ]);

    return {
      data: transactions.map((transaction) =>
        this.toTransactionResponse(transaction),
      ),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  /** The vendor's wallet, created empty on first use (race-safe: a concurrent create is skipped). */
  private async ensureVendorWallet(
    client: Pick<Prisma.TransactionClient, 'vendorWallet'>,
    vendorId: string,
  ): Promise<{ id: string }> {
    const found = await client.vendorWallet.findUnique({
      where: { vendorId },
      select: { id: true },
    });
    if (found) return found;

    await client.vendorWallet.createMany({
      data: [{ vendorId }],
      skipDuplicates: true,
    });
    const created = await client.vendorWallet.findUnique({
      where: { vendorId },
      select: { id: true },
    });
    if (!created) throw new NotFoundException('Vendor wallet not found');
    return created;
  }

  private ledgerPayload(
    walletId: string,
    vendorId: string,
    amount: Prisma.Decimal,
    reason: WalletTransactionReason,
    referenceId: string,
    after: {
      balance: Prisma.Decimal;
      pendingBalance: Prisma.Decimal;
      lifetimeEarnings: Prisma.Decimal;
    },
  ) {
    return {
      walletId,
      vendorId,
      amount: amount.toFixed(2),
      currency: WALLET_CURRENCY,
      reason,
      referenceId,
      balanceAfter: after.balance.toFixed(2),
      pendingBalanceAfter: after.pendingBalance.toFixed(2),
      lifetimeEarningsAfter: after.lifetimeEarnings.toFixed(2),
    };
  }

  private toTransactionResponse(transaction: {
    id: string;
    amount: Prisma.Decimal;
    type: WalletTransactionType;
    reason: WalletTransactionReason;
    referenceId: string | null;
    createdAt: Date;
  }) {
    return {
      id: transaction.id,
      amount: Number(transaction.amount),
      type: transaction.type,
      reason: transaction.reason,
      referenceId: transaction.referenceId,
      createdAt: transaction.createdAt,
    };
  }

  private assertPositiveAmount(amount: Prisma.Decimal): void {
    if (amount.lte(0)) {
      throw new BadRequestException('Wallet amount must be greater than zero');
    }
  }
}
