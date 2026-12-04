import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { WorkflowClientService } from '@api/infrastructure/workflows/workflow-client.service';
import { TASK_QUEUES } from '@api/infrastructure/workflows/workflow.config';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

const HANDLED_TYPES = [
  DomainEvents.PAYMENT_INITIATED,
  DomainEvents.PAYMENT_CONFIRMED,
  DomainEvents.PAYMENT_FAILED,
] as const;

interface PaymentPayload {
  paymentId?: string;
}

/**
 * Runs the payment verification timer.
 *
 * - `payment.initiated` starts `paymentVerificationWorkflow` (id `payment-verification:<paymentId>`), which
 *   checks with the provider that the payment really settles and flags it for a person if it never does.
 * - `payment.confirmed` and `payment.failed` signal `paymentSettled` so the workflow ends without more calls.
 *   A signal to a workflow that is not running (never started, or already finished) is fine.
 *
 * The workflow id is the business key and the reuse policy rejects a second run, so a redelivered start is a
 * no-op, also after the run finished. If Temporal cannot be reached the handler throws and the queue retries.
 */
@Injectable()
export class PaymentVerificationTriggerConsumer implements OnModuleInit {
  private readonly logger = new Logger(PaymentVerificationTriggerConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly temporal: WorkflowClientService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.WF_PAYMENT_VERIFICATION,
      async (raw) => {
        const event = parseEnvelope<PaymentPayload>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        const { paymentId } = event.payload;
        if (!paymentId) {
          throw new PermanentConsumerError(`${event.type} has no paymentId`);
        }
        const workflowId = `payment-verification:${paymentId}`;

        if (event.type === DomainEvents.PAYMENT_INITIATED) {
          const result = await this.temporal.startWorkflow({
            workflowType: 'paymentVerificationWorkflow',
            workflowId,
            taskQueue: TASK_QUEUES.payments,
            args: [{ paymentId }],
            idReusePolicy: 'REJECT_DUPLICATE',
          });
          if (!result.started) {
            this.logger.debug(
              `Verification workflow for payment ${paymentId} already exists; ignoring duplicate.`,
            );
          }
          return;
        }

        const signalled = await this.temporal.signal(
          workflowId,
          'paymentSettled',
        );
        if (!signalled) {
          this.logger.debug(
            `No running verification workflow for payment ${paymentId}; nothing to signal.`,
          );
        }
      },
    );
  }
}
