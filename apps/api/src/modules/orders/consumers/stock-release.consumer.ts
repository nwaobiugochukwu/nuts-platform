import { restoreOrderStock } from '@api/modules/inventory/utils/restore-order-stock.util';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { OrderStatus, StockMovementReason } from '@prisma/client';
import { STOCK_RESTORE_FROM_STATUSES } from '../constants/order-status.constants';

const HANDLED_TYPES = [
  DomainEvents.ORDER_CANCELLED,
  DomainEvents.ORDER_EXPIRED,
  DomainEvents.ORDER_REFUNDED,
] as const;

interface StockReleasePayload {
  orderId?: string;
  /** Present on order.cancelled and order.expired: the status the order was cancelled from. */
  previousStatus?: string;
}

/**
 * Puts the stock of an order back on the shelf when the order ends without being fulfilled:
 * cancelled, expired unpaid, or refunded. It used to happen inline in the status change and in the
 * refund settlement. Now it reacts to the fact, so a crash cannot skip it and a redelivery cannot
 * repeat it: the order's `stockRestored` flag is claimed with a conditional update in the same
 * transaction as the restore, so the stock goes back exactly once however many events arrive
 * (a cancelled order is never refunded, and a refunded one was never cancelled, but the guard does
 * not rely on that).
 */
@Injectable()
export class StockReleaseConsumer implements OnModuleInit {
  private readonly logger = new Logger(StockReleaseConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly transactions: TransactionRunnerService,
    private readonly processed: ProcessedEventService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.STOCK_RELEASE,
      async (raw) => {
        const event = parseEnvelope<StockReleasePayload>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        const { orderId } = event.payload;
        if (!orderId) {
          throw new PermanentConsumerError(`${event.type} has no orderId`);
        }
        await this.processed.runOnce('stock-release', event.eventId, () =>
          this.release(orderId, event.type, event.payload.previousStatus),
        );
      },
    );
  }

  private async release(
    orderId: string,
    type: string,
    previousStatus: string | undefined,
  ): Promise<void> {
    // Stock is deducted when the order is placed, so every status an order can be cancelled from holds it.
    if (
      type !== DomainEvents.ORDER_REFUNDED &&
      previousStatus &&
      !STOCK_RESTORE_FROM_STATUSES.includes(previousStatus as OrderStatus)
    ) {
      this.logger.warn(
        `Order ${orderId} was cancelled from ${previousStatus}, which holds no reserved stock; nothing to restore.`,
      );
      return;
    }

    const reason =
      type === DomainEvents.ORDER_REFUNDED
        ? StockMovementReason.ORDER_REFUNDED
        : type === DomainEvents.ORDER_EXPIRED
          ? StockMovementReason.ORDER_EXPIRED
          : StockMovementReason.ORDER_CANCELLED;
    const description =
      type === DomainEvents.ORDER_REFUNDED
        ? 'Stock restored after Paystack refund processed'
        : type === DomainEvents.ORDER_EXPIRED
          ? 'Stock restored after the order expired unpaid'
          : 'Stock restored after order cancellation';

    await this.transactions.run(
      async (ctx) => {
        const tx = ctx.tx;
        // The claim is the idempotency guard: only the first event to flip the flag restores.
        const claimed = await tx.order.updateMany({
          where: { id: orderId, stockRestored: false },
          data: { stockRestored: true },
        });
        if (claimed.count !== 1) return;

        const items = await tx.orderItem.findMany({
          where: { orderId },
          select: {
            id: true,
            productId: true,
            variantId: true,
            quantity: true,
          },
        });
        const restored = await restoreOrderStock(
          tx,
          orderId,
          items,
          reason,
          description,
        );
        // Written with the restore: a failed publish rolls the restore (and its claim) back, so the retry does both.
        for (const row of restored) {
          await ctx.publish({
            type: DomainEvents.STOCK_RELEASED,
            aggregate: { type: 'product', id: row.productId },
            actor: { type: 'system' },
            payload: {
              productId: row.productId,
              ...(row.variantId ? { variantId: row.variantId } : {}),
              quantity: row.quantity,
              orderId,
            },
          });
        }
      },
      { name: 'stock-release.restore' },
    );
  }
}
