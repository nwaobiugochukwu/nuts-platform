import { UNPAID_ORDER_EXPIRATION } from '@api/common/constants';
import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { fakeRabbit } from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { OrderPaymentExpiryTriggerConsumer } from '../consumers/order-payment-expiry-trigger.consumer';

describe('OrderPaymentExpiryTriggerConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let temporal: { startWorkflow: jest.Mock; signalWithStart: jest.Mock };
  let consumer: OrderPaymentExpiryTriggerConsumer;

  const event = (type: string, payload: object = { orderId: 'ord-1' }) =>
    buildEnvelope(
      { type, aggregate: { type: 'order', id: 'ord-1' }, payload },
      { eventId: 'e-1' },
    );

  const expectedStart = {
    workflowType: 'orderPaymentExpiryWorkflow',
    workflowId: 'order-payment:ord-1',
    taskQueue: 'nuts-payments',
    args: [
      {
        orderId: 'ord-1',
        timeoutMs: UNPAID_ORDER_EXPIRATION.PENDING_TTL_MINUTES * 60 * 1000,
      },
    ],
    idReusePolicy: 'REJECT_DUPLICATE',
  };

  beforeEach(() => {
    harness = fakeRabbit();
    temporal = {
      startWorkflow: jest.fn().mockResolvedValue({ started: true }),
      signalWithStart: jest.fn().mockResolvedValue(true),
    };
    consumer = new OrderPaymentExpiryTriggerConsumer(
      harness.rabbit,
      temporal as never,
    );
    jest
      .spyOn((consumer as any).logger, 'debug')
      .mockImplementation(() => undefined);
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.WF_ORDER_PAYMENT)(raw);
  }

  it('starts the expiry workflow on order.placed with the arguments checkout used to pass', async () => {
    await handle(event('order.placed'));

    expect(temporal.startWorkflow).toHaveBeenCalledWith(expectedStart);
    expect(temporal.signalWithStart).not.toHaveBeenCalled();
  });

  it('signals orderPaid on order.paid, starting the workflow if the paid event won the race', async () => {
    await handle(event('order.paid'));

    expect(temporal.signalWithStart).toHaveBeenCalledWith({
      ...expectedStart,
      signal: 'orderPaid',
    });
    expect(temporal.startWorkflow).not.toHaveBeenCalled();
  });

  it('treats a duplicate order.placed as success (workflow id already taken)', async () => {
    temporal.startWorkflow.mockResolvedValue({
      started: false,
      reason: 'already_started',
    });

    await expect(handle(event('order.placed'))).resolves.toBeUndefined();
  });

  it('treats order.paid for a finished workflow as success', async () => {
    temporal.signalWithStart.mockResolvedValue(false);

    await expect(handle(event('order.paid'))).resolves.toBeUndefined();
  });

  it.each(['order.placed', 'order.paid'])(
    'throws when Temporal is unreachable on %s, so the queue retries',
    async (type) => {
      temporal.startWorkflow.mockRejectedValue(new Error('ECONNREFUSED'));
      temporal.signalWithStart.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(handle(event(type))).rejects.toThrow('ECONNREFUSED');
    },
  );

  it('dead-letters an event without an orderId and ignores nothing silently', async () => {
    await expect(handle(event('order.placed', {}))).rejects.toThrow(
      PermanentConsumerError,
    );
    expect(temporal.startWorkflow).not.toHaveBeenCalled();
  });

  it.each(['order.cancelled', 'order.refunded'])(
    'is not bound to %s: an unexpected type is dead-lettered',
    async (type) => {
      await expect(handle(event(type))).rejects.toThrow(PermanentConsumerError);
    },
  );
});
