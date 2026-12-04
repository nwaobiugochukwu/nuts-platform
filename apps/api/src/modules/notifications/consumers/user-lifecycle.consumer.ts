import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

const HANDLED_TYPES = [
  DomainEvents.USER_DEACTIVATED,
  DomainEvents.USER_SUSPENDED,
  DomainEvents.USER_REACTIVATED,
  DomainEvents.USER_DELETION_REQUESTED,
  DomainEvents.USER_ANONYMISED,
] as const;

interface UserLifecyclePayload {
  userId?: string;
}

/**
 * Reacts to a shopper account changing state: deactivated, suspended, reactivated, deletion
 * requested, anonymised.
 *
 * The code that made these changes never sent an email or a notice for any of them, so there is
 * nothing to move here and the consumer sends nothing: it only records the transition. It exists
 * so the lifecycle has its own queue, retry and dead-letter path, and so a notice (for example "your account
 * was suspended") is added here, not inside the services. The cleanup that goes with an
 * anonymisation (sessions, tokens, push subscriptions) is part of the same transaction as the
 * anonymisation itself and is not repeated here. A redelivered event is skipped by event id.
 */
@Injectable()
export class UserLifecycleConsumer implements OnModuleInit {
  private readonly logger = new Logger(UserLifecycleConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly processed: ProcessedEventService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.USER_LIFECYCLE,
      async (raw) => {
        const event = parseEnvelope<UserLifecyclePayload>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        const { userId } = event.payload;
        if (!userId) {
          throw new PermanentConsumerError(`${event.type} has no userId`);
        }
        await this.processed.runOnce('user-lifecycle', event.eventId, () => {
          this.logger.log(`${event.type} for user ${userId}`);
          return Promise.resolve();
        });
      },
    );
  }
}
