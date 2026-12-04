import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { WorkflowClientService } from '@api/infrastructure/workflows/workflow-client.service';
import { TASK_QUEUES } from '@api/infrastructure/workflows/workflow.config';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

interface RefundRequestedPayload {
  refundId?: string;
}

/**
 * Starts the refund reconciliation workflow when a refund is requested: it polls the provider until the
 * refund settles. The workflow id is `refund:<refundId>` and the reuse policy rejects a second run, so a
 * redelivered `payment.refund_requested` is a no-op. If Temporal cannot be reached the handler throws and
 * the queue retries.
 */
@Injectable()
export class RefundReconcileTriggerConsumer implements OnModuleInit {
  private readonly logger = new Logger(RefundReconcileTriggerConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly temporal: WorkflowClientService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.WF_REFUND,
      async (raw) => {
        const event = parseEnvelope<RefundRequestedPayload>(raw, {
          type: [DomainEvents.PAYMENT_REFUND_REQUESTED],
          supportedVersions: [1],
        });
        const { refundId } = event.payload;
        if (!refundId) {
          throw new PermanentConsumerError(`${event.type} has no refundId`);
        }
        const result = await this.temporal.startWorkflow({
          workflowType: 'refundReconcileWorkflow',
          workflowId: `refund:${refundId}`,
          taskQueue: TASK_QUEUES.payments,
          args: [{ refundId }],
          idReusePolicy: 'REJECT_DUPLICATE',
        });
        if (!result.started) {
          this.logger.debug(
            `Reconcile workflow for refund ${refundId} already exists; ignoring duplicate.`,
          );
        }
      },
    );
  }
}
