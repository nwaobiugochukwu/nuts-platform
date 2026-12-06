import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { FulfillmentDeliveryConsumer } from '../consumers/fulfillment-delivery.consumer';

describe('FulfillmentDeliveryConsumer', () => {
  const event = (payload: object, eventId = 'e-1') =>
    buildEnvelope(
      {
        type: 'order.paid',
        aggregate: { type: 'order', id: 'ord-1' },
        payload,
      },
      { eventId },
    );

  const setup = (handled: string[] = []) => {
    const harness = fakeRabbit();
    const idempotency = fakeProcessed(handled);
    const fulfillment = { createForOrder: jest.fn().mockResolvedValue(true) };
    const consumer = new FulfillmentDeliveryConsumer(
      harness.rabbit,
      idempotency.processed,
      fulfillment as never,
    );
    const handle = async (raw: unknown) => {
      await consumer.onModuleInit();
      return harness.handlerFor(RABBITMQ_QUEUES.FULFILLMENT_DELIVERY)(raw);
    };
    return { handle, fulfillment };
  };

  it('creates the delivery for a paid order', async () => {
    const { handle, fulfillment } = setup();
    await handle(event({ orderId: 'ord-1' }));
    expect(fulfillment.createForOrder).toHaveBeenCalledWith('ord-1');
  });

  it('skips an event it already handled', async () => {
    const { handle, fulfillment } = setup(['e-1']);
    await handle(event({ orderId: 'ord-1' }));
    expect(fulfillment.createForOrder).not.toHaveBeenCalled();
  });

  it('rejects an event with no order as permanently bad', async () => {
    const { handle } = setup();
    await expect(handle(event({}))).rejects.toBeInstanceOf(
      PermanentConsumerError,
    );
  });
});
