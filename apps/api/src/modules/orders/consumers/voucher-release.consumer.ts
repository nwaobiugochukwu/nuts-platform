import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { releaseDiscountUsage } from '@api/modules/discounts/utils/discount-funding.util';
import { Injectable, OnModuleInit } from '@nestjs/common';

const HANDLED_TYPES = [
  DomainEvents.ORDER_CANCELLED,
  DomainEvents.ORDER_EXPIRED,
  DomainEvents.ORDER_REFUNDED,
  DomainEvents.PAYMENT_FAILED,
] as const;

/**
 * Gives the discount code and voucher an order consumed back when the order will never be paid
 * (cancelled, expired, its payment failed) or was refunded. It used to be called inline by the
 * status change and the refund settlement. Releasing is idempotent on its own: the usage row is
 * the key, so a second event for the same order (an expired order whose payment had already
 * failed, say) releases nothing more.
 */
@Injectable()
export class VoucherReleaseConsumer implements OnModuleInit {
  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly transactions: TransactionRunnerService,
    private readonly processed: ProcessedEventService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.VOUCHER_RELEASE,
      async (raw) => {
        const event = parseEnvelope<{ orderId?: string }>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        const { orderId } = event.payload;
        if (!orderId) {
          throw new PermanentConsumerError(`${event.type} has no orderId`);
        }
        await this.processed.runOnce('voucher-release', event.eventId, () =>
          this.transactions.run(
            async (ctx) => {
              const released = await releaseDiscountUsage(ctx.tx, orderId);
              // The facts commit with the release itself; a repeat releases nothing, so announces nothing.
              for (const usage of released) {
                await ctx.publish({
                  type: 'discount.usage_released',
                  aggregate: { type: 'discount', id: usage.discountId },
                  payload: {
                    discountId: usage.discountId,
                    userId: usage.userId,
                    orderId,
                  },
                });
                if (usage.voucherReleased) {
                  await ctx.publish({
                    type: 'voucher.released',
                    aggregate: { type: 'discount', id: usage.discountId },
                    payload: {
                      discountId: usage.discountId,
                      userId: usage.userId,
                      reason: 'ORDER_RELEASED',
                      orderId,
                    },
                  });
                }
              }
            },
            { name: 'voucher-release.release' },
          ),
        );
      },
    );
  }
}
