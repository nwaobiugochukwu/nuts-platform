import { Injectable, OnModuleInit } from '@nestjs/common';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { FulfillmentService } from '../services/fulfillment.service';

interface OrderPaidFields {
  orderId?: string;
}

/**
 * When an order is paid it gets its parcel and one handover for each vendor on it. It reacts to the
 * `order.paid` fact instead of being called by payment confirmation, so payment code never waits on
 * fulfillment and a crash cannot skip it; redelivery is harmless because an order has one parcel.
 */
@Injectable()
export class FulfillmentParcelConsumer implements OnModuleInit {
  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly processed: ProcessedEventService,
    private readonly fulfillment: FulfillmentService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.FULFILLMENT_PARCEL,
      async (raw) => {
        const event = parseEnvelope<OrderPaidFields>(raw, {
          type: [DomainEvents.ORDER_PAID],
          supportedVersions: [1],
        });
        const { orderId } = event.payload;
        if (!orderId)
          throw new PermanentConsumerError('order.paid has no orderId');
        await this.processed.runOnce('fulfillment-parcel', event.eventId, () =>
          this.fulfillment.createForOrder(orderId).then(() => undefined),
        );
      },
    );
  }
}
