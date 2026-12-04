import { VENDOR_COMMISSION_RATE } from '@api/common/constants/commission.constants';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import {
  computeVendorEarnings,
  loadVendorFundedDiscounts,
} from '@api/modules/discounts/utils/discount-funding.util';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma, WalletTransactionReason } from '@prisma/client';
import { WalletService } from '../services/wallet.service';

const HANDLED_TYPES = [
  DomainEvents.ORDER_PAID,
  DomainEvents.ORDER_DELIVERED,
  DomainEvents.PAYMENT_REFUNDED,
] as const;

/**
 * Moves vendor money on the wallet ledger. It used to happen inline: the payment confirmation
 * credited pending earnings, the delivery status change settled them, and the refund settlement
 * reversed them, each inside someone else's transaction. Now each is a reaction to the fact:
 *
 *   order.paid        credit the vendor's pending earnings (SALE)
 *   order.delivered   settle pending into the available balance (COMMISSION)
 *   payment.refunded  reverse the pending earnings (REFUND)
 *
 * The queue delivers one message at a time, in order. Every vendor is applied in its own ledger
 * transaction, which also writes the wallet events. A redelivery is harmless twice over: the event
 * id is de-duplicated, and the ledger refuses a second SALE, COMMISSION or REFUND entry for the
 * same vendor and order (a unique violation), which this consumer treats as "already applied".
 */
@Injectable()
export class WalletLedgerConsumer implements OnModuleInit {
  private readonly logger = new Logger(WalletLedgerConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly prisma: PrismaService,
    private readonly wallets: WalletService,
    private readonly processed: ProcessedEventService,
    private readonly transactions: TransactionRunnerService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.WALLET_LEDGER,
      async (raw) => {
        const event = parseEnvelope<{ orderId?: string }>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        const { orderId } = event.payload;
        if (!orderId) {
          throw new PermanentConsumerError(`${event.type} has no orderId`);
        }
        await this.processed.runOnce('wallet-ledger', event.eventId, () =>
          this.dispatch(event.type, orderId),
        );
      },
    );
  }

  private dispatch(type: string, orderId: string): Promise<void> {
    switch (type) {
      case DomainEvents.ORDER_PAID:
        return this.creditPending(orderId);
      case DomainEvents.ORDER_DELIVERED:
        return this.settle(orderId);
      case DomainEvents.PAYMENT_REFUNDED:
        return this.reverse(orderId);
      default:
        // parseEnvelope already limits the types; this guards a future addition to the list.
        this.logger.error(`No handler for ${type}`);
        return Promise.reject(new Error(`No handler for ${type}`));
    }
  }

  /** (gross sales - vendor-funded discount) x rate, per vendor, in Decimal. */
  private async computeEarnings(
    orderId: string,
  ): Promise<Map<string, Prisma.Decimal>> {
    const items = await this.prisma.orderItem.findMany({
      where: { orderId },
      select: { vendorId: true, quantity: true, unitPrice: true },
    });
    return computeVendorEarnings(
      items,
      VENDOR_COMMISSION_RATE,
      await loadVendorFundedDiscounts(this.prisma, orderId),
    );
  }

  private async creditPending(orderId: string): Promise<void> {
    const earnings = await this.computeEarnings(orderId);
    for (const [vendorId, earning] of earnings) {
      // A vendor-funded discount can reduce earnings to zero.
      if (earning.lessThanOrEqualTo(0)) continue;
      await this.applyOnce(`SALE credit of order ${orderId}`, () =>
        this.wallets.creditVendorPending(vendorId, earning, orderId),
      );
    }
  }

  private async settle(orderId: string): Promise<void> {
    // Settle exactly what was credited at payment time; fall back to the computed figure only for
    // vendors with no ledger entry.
    const credited = await this.wallets.loadOrderLedgerAmounts(
      orderId,
      WalletTransactionReason.SALE,
    );
    const computed = await this.computeEarnings(orderId);
    for (const [vendorId, figure] of computed) {
      const amount = credited.get(vendorId) ?? figure;
      if (amount.lessThanOrEqualTo(0)) continue;
      await this.applyOnce(`COMMISSION settlement of order ${orderId}`, () =>
        this.wallets.settleVendorEarning(vendorId, amount, orderId),
      );
    }
  }

  private async reverse(orderId: string): Promise<void> {
    // Reverse exactly what was credited (ledger amounts), not a recomputation, so the vendor
    // wallet nets to zero on refund.
    const credited = await this.wallets.loadOrderLedgerAmounts(
      orderId,
      WalletTransactionReason.SALE,
    );
    const settled = await this.wallets.loadOrderLedgerAmounts(
      orderId,
      WalletTransactionReason.COMMISSION,
    );
    for (const [vendorId, earning] of credited) {
      if (earning.lessThanOrEqualTo(0)) continue;
      if (settled.has(vendorId)) {
        // The money already moved to the available balance; pending no longer holds it.
        this.logger.warn(
          `Order ${orderId} was refunded after vendor ${vendorId} was settled; the earnings cannot be reversed from pending and need a manual adjustment.`,
        );
        await this.flagForManualAdjustment(orderId, vendorId, earning);
        continue;
      }
      await this.applyOnce(`REFUND reversal of order ${orderId}`, () =>
        this.wallets.debitVendorPending(vendorId, earning, orderId),
      );
    }
  }

  /**
   * A log line is not enough for money: tell the admins. The finding is published as
   * `payment.reconciliation_needed` (the same alert the refund and charge cases use), so it
   * reaches them as a notice and is kept in the audit trail. A redelivery of the refund event is
   * already de-duplicated, and the notice carries a dedupe key, so it is raised once.
   */
  private async flagForManualAdjustment(
    orderId: string,
    vendorId: string,
    earning: Prisma.Decimal,
  ): Promise<void> {
    const payment = await this.prisma.payment.findFirst({
      where: { orderId },
      select: { id: true },
    });
    if (!payment) return;
    await this.transactions.run(
      (ctx) =>
        ctx.publish({
          type: DomainEvents.PAYMENT_RECONCILIATION_NEEDED,
          aggregate: { type: 'payment', id: payment.id },
          actor: { type: 'system' },
          payload: {
            kind: 'vendor_wallet',
            paymentId: payment.id,
            orderId,
            vendorId,
            reason: `Order ${orderId} was refunded after vendor ${vendorId} was settled. ${earning.toFixed(2)} of earnings cannot be reversed from pending and need a manual wallet adjustment.`,
          },
        }),
      { name: 'wallet-ledger.flag-reversal', preset: 'short' },
    );
  }

  /** A ledger entry that already exists means the money already moved: that is success. */
  private async applyOnce(
    what: string,
    apply: () => Promise<void>,
  ): Promise<void> {
    try {
      await apply();
    } catch (error) {
      if (!this.wallets.isLedgerAlreadyApplied(error)) throw error;
      this.logger.warn(`${what} was already applied; skipping.`);
    }
  }
}
