import { UNPAID_ORDER_EXPIRATION } from '@api/common/constants';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import {
  WorkflowClientService,
  type StartWorkflowInput,
} from '@api/infrastructure/workflows/workflow-client.service';
import { TASK_QUEUES } from '@api/infrastructure/workflows/workflow.config';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

const HANDLED_TYPES = [
  DomainEvents.ORDER_PLACED,
  DomainEvents.ORDER_PAID,
] as const;

interface OrderPayload {
  orderId?: string;
}

/**
 * Starts the unpaid-order expiry timer when an order is placed and tells it the order is paid.
 *
 * - `order.placed` starts `orderPaymentExpiryWorkflow` (id `order-payment:<orderId>`), which sleeps for the
 *   checkout TTL and cancels the order if payment never arrives.
 * - `order.paid` signals `orderPaid` so the timer exits without cancelling. It is a signal-with-start: the
 *   two events travel on different queues, so a paid signal that wins the race still reaches a workflow
 *   (which exits at once) instead of being lost, and the later `order.placed` finds the id taken.
 *
 * `order.cancelled` and `order.refunded` are not handled: the expiry activity only cancels an order that is
 * still pending, so a timer that outlives its order is harmless.
 *
 * The workflow id is the business key and the reuse policy rejects a second run, so a redelivered event is a
 * no-op, also after the run finished. If Temporal cannot be reached the handler throws and the queue retries.
 */
@Injectable()
export class OrderPaymentExpiryTriggerConsumer implements OnModuleInit {
  private readonly logger = new Logger(OrderPaymentExpiryTriggerConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly temporal: WorkflowClientService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.WF_ORDER_PAYMENT,
      async (raw) => {
        const event = parseEnvelope<OrderPayload>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        const { orderId } = event.payload;
        if (!orderId) {
          throw new PermanentConsumerError(`${event.type} has no orderId`);
        }
        const start: StartWorkflowInput = {
          workflowType: 'orderPaymentExpiryWorkflow',
          workflowId: `order-payment:${orderId}`,
          taskQueue: TASK_QUEUES.payments,
          args: [
            {
              orderId,
              timeoutMs:
                UNPAID_ORDER_EXPIRATION.PENDING_TTL_MINUTES * 60 * 1000,
            },
          ],
          idReusePolicy: 'REJECT_DUPLICATE',
        };

        if (event.type === DomainEvents.ORDER_PLACED) {
          const result = await this.temporal.startWorkflow(start);
          if (!result.started) {
            this.logger.debug(
              `Expiry workflow for order ${orderId} already exists; ignoring duplicate.`,
            );
          }
          return;
        }
        await this.temporal.signalWithStart({
          ...start,
          signal: 'orderPaid',
        });
      },
    );
  }
}
