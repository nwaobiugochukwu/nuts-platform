import { ABANDONED_CART } from '@api/common/constants';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import type {
  CartClearedPayload,
  OrderPlacedPayload,
  ShopperCartActivityPayload,
} from '@api/infrastructure/messaging/events/event-payloads.types';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { WorkflowClientService } from '@api/infrastructure/workflows/workflow-client.service';
import { TASK_QUEUES } from '@api/infrastructure/workflows/workflow.config';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

const HANDLED_TYPES = [
  DomainEvents.SHOPPER_CART_ITEM_ADDED,
  DomainEvents.SHOPPER_CART_ITEM_REMOVED,
  DomainEvents.CART_CLEARED,
  DomainEvents.ORDER_PLACED,
] as const;

type Payload = ShopperCartActivityPayload &
  Partial<CartClearedPayload> &
  Partial<OrderPlacedPayload>;

const cartWorkflowId = (cartId: string) => `cart-recovery:${cartId}`;

/**
 * Keeps the abandoned-cart recovery timer in step with the cart.
 *
 * - `shopper.cart_item_added` and `shopper.cart_item_removed` (shopper activity, published directly and
 *   never through the outbox, by design) start the workflow `cart-recovery:<cartId>` if it is not running
 *   and reset its timer with a `cartActivity` signal (signal-with-start). A guest cart has no user to
 *   remind, so an event without `userId` or `cartId` is ignored.
 * - `cart.cleared` and `order.placed` (checkout consumes the cart) send `cartClosed`, so the workflow exits
 *   without a reminder. No running workflow is a normal outcome, not an error.
 *
 * Every call is idempotent: a repeated activity signal only resets the timer again, and a repeated close
 * finds nothing to close. If Temporal cannot be reached the handler throws and the queue retries.
 */
@Injectable()
export class CartRecoveryTriggerConsumer implements OnModuleInit {
  private readonly logger = new Logger(CartRecoveryTriggerConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly temporal: WorkflowClientService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.WF_CART_RECOVERY,
      async (raw) => {
        const event = parseEnvelope<Payload>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        const { cartId, userId } = event.payload;
        if (!cartId) {
          // Old order.placed events and guest activity carry no cart: nothing to track.
          this.logger.debug(`${event.type} has no cartId; ignoring.`);
          return;
        }
        if (
          event.type === DomainEvents.CART_CLEARED ||
          event.type === DomainEvents.ORDER_PLACED
        ) {
          await this.temporal.signal(cartWorkflowId(cartId), 'cartClosed');
          return;
        }
        if (!userId) {
          this.logger.debug(`${event.type} is a guest cart; ignoring.`);
          return;
        }
        await this.temporal.signalWithStart({
          workflowType: 'cartRecoveryWorkflow',
          workflowId: cartWorkflowId(cartId),
          taskQueue: TASK_QUEUES.lifecycle,
          args: [
            {
              cartId,
              userId,
              reminderDelayMs:
                ABANDONED_CART.FIRST_REMINDER_HOURS * 60 * 60 * 1000,
            },
          ],
          signal: 'cartActivity',
          signalArgs: [{ updatedAtMs: Date.now() }],
        });
      },
    );
  }
}
