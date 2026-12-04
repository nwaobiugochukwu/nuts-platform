import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import type {
  UserDeactivatedPayload,
  UserReactivatedPayload,
} from '@api/infrastructure/messaging/events/event-payloads.types';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { WorkflowClientService } from '@api/infrastructure/workflows/workflow-client.service';
import { TASK_QUEUES } from '@api/infrastructure/workflows/workflow.config';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

const HANDLED_TYPES = [
  DomainEvents.USER_DEACTIVATED,
  DomainEvents.USER_REACTIVATED,
] as const;

type Payload = Partial<UserDeactivatedPayload> &
  Partial<UserReactivatedPayload>;

/**
 * Runs the grace period of a deactivated account.
 *
 * - `user.deactivated` starts `accountDeletionWorkflow` (id `account-deletion:<userId>`) with the grace period
 *   from the event (`graceEndsAt` minus `deactivatedAt`). A deactivation by an admin carries `adminId` and has
 *   no grace period: it is not a self-service deletion, so no workflow is started (as before).
 * - `user.reactivated` signals `accountReactivated`, which makes a running workflow exit without deleting.
 *   No running workflow is a normal outcome.
 *
 * The reuse policy allows a new run once the old one is closed, because an account can be deactivated again
 * after a reactivation. A stale duplicate start is harmless: the deletion activity re-checks that the account
 * is still deactivated. If Temporal cannot be reached the handler throws and the queue retries.
 */
@Injectable()
export class AccountDeletionTriggerConsumer implements OnModuleInit {
  private readonly logger = new Logger(AccountDeletionTriggerConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly temporal: WorkflowClientService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.WF_ACCOUNT_DELETION,
      async (raw) => {
        const event = parseEnvelope<Payload>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        const { userId } = event.payload;
        if (!userId) {
          throw new PermanentConsumerError(`${event.type} has no userId`);
        }
        const workflowId = `account-deletion:${userId}`;

        if (event.type === DomainEvents.USER_REACTIVATED) {
          await this.temporal.signal(workflowId, 'accountReactivated');
          return;
        }

        if (event.payload.adminId) {
          this.logger.debug(
            `User ${userId} was deactivated by an admin; no grace-period workflow.`,
          );
          return;
        }
        const gracePeriodMs =
          Date.parse(event.payload.graceEndsAt ?? '') -
          Date.parse(event.payload.deactivatedAt ?? '');
        if (!Number.isFinite(gracePeriodMs)) {
          throw new PermanentConsumerError(
            `${event.type} has no usable deactivatedAt and graceEndsAt`,
          );
        }
        const result = await this.temporal.startWorkflow({
          workflowType: 'accountDeletionWorkflow',
          workflowId,
          taskQueue: TASK_QUEUES.lifecycle,
          args: [{ userId, gracePeriodMs: Math.max(0, gracePeriodMs) }],
          idReusePolicy: 'ALLOW_DUPLICATE',
        });
        if (!result.started) {
          this.logger.debug(
            `Deletion workflow for user ${userId} already running; ignoring duplicate.`,
          );
        }
      },
    );
  }
}
