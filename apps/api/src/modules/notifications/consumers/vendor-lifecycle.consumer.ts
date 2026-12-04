import { EmailService } from '@api/infrastructure/mail/email.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import type {
  VendorApprovedPayload,
  VendorRegisteredPayload,
} from '@api/infrastructure/messaging/events/event-payloads.types';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

const HANDLED_TYPES = [
  DomainEvents.VENDOR_REGISTERED,
  DomainEvents.VENDOR_APPROVED,
  DomainEvents.VENDOR_REJECTED,
  DomainEvents.VENDOR_VERIFIED,
  DomainEvents.VENDOR_DEACTIVATED,
  DomainEvents.VENDOR_REACTIVATED,
] as const;

type VendorLifecyclePayload = Partial<
  VendorRegisteredPayload & VendorApprovedPayload
>;

/**
 * The vendor onboarding emails: "application received" when a store registers and "approved" when
 * an admin approves it. Both used to be sent inline (fire and forget, so a crash or a mail outage
 * lost them); now they react to a fact written in the transaction that caused it, are retried and
 * dead-lettered, and are skipped on redelivery by event id.
 *
 * Verification, rejection, deactivation and reactivation sent nothing before, so they send nothing
 * now; the events are bound so a notice can be added here later without touching the services.
 */
@Injectable()
export class VendorLifecycleConsumer implements OnModuleInit {
  private readonly logger = new Logger(VendorLifecycleConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly emails: EmailService,
    private readonly processed: ProcessedEventService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.VENDOR_LIFECYCLE,
      async (raw) => {
        const event = parseEnvelope<VendorLifecyclePayload>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        await this.processed.runOnce('vendor-lifecycle', event.eventId, () =>
          this.dispatch(event.type, event.payload),
        );
      },
    );
  }

  private async dispatch(
    type: string,
    payload: VendorLifecyclePayload,
  ): Promise<void> {
    switch (type) {
      case DomainEvents.VENDOR_REGISTERED:
        await this.emails.sendVendorApplicationReceivedEmail(
          this.required(type, payload.email, 'email'),
          this.required(type, payload.storeName, 'storeName'),
          payload.firstName || undefined,
        );
        return;
      case DomainEvents.VENDOR_APPROVED:
        await this.emails.sendVendorApprovedEmail(
          this.required(type, payload.email, 'email'),
          this.required(type, payload.storeName, 'storeName'),
          payload.firstName || undefined,
        );
        return;
      default:
        // No email or notice has ever been sent for these transitions.
        this.logger.log(`${type} for vendor ${payload.vendorId ?? '?'}`);
    }
  }

  private required(
    type: string,
    value: string | undefined,
    field: string,
  ): string {
    if (!value) throw new PermanentConsumerError(`${type} has no ${field}`);
    return value;
  }
}
