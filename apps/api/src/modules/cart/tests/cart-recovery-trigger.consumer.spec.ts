import { ABANDONED_CART } from '@api/common/constants';
import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { fakeRabbit } from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { CartRecoveryTriggerConsumer } from '../consumers/cart-recovery-trigger.consumer';

describe('CartRecoveryTriggerConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let temporal: { signalWithStart: jest.Mock; signal: jest.Mock };
  let consumer: CartRecoveryTriggerConsumer;

  const event = (type: string, payload: object) =>
    buildEnvelope(
      { type, aggregate: { type: 'cart', id: 'cart-1' }, payload },
      { eventId: 'e-1' },
    );

  beforeEach(() => {
    harness = fakeRabbit();
    temporal = {
      signalWithStart: jest.fn().mockResolvedValue(true),
      signal: jest.fn().mockResolvedValue(true),
    };
    consumer = new CartRecoveryTriggerConsumer(
      harness.rabbit,
      temporal as never,
    );
    jest
      .spyOn((consumer as any).logger, 'debug')
      .mockImplementation(() => undefined);
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.WF_CART_RECOVERY)(raw);
  }

  it.each(['shopper.cart_item_added', 'shopper.cart_item_removed'])(
    'resets the recovery timer on %s with the arguments the cart service used to pass',
    async (type) => {
      const before = Date.now();
      await handle(
        event(type, {
          id: 'a-1',
          userId: 'user-1',
          cartId: 'cart-1',
          productId: 'p-1',
        }),
      );

      expect(temporal.signalWithStart).toHaveBeenCalledTimes(1);
      const call = temporal.signalWithStart.mock.calls[0][0];
      expect(call).toMatchObject({
        workflowType: 'cartRecoveryWorkflow',
        workflowId: 'cart-recovery:cart-1',
        taskQueue: 'nuts-lifecycle',
        args: [
          {
            cartId: 'cart-1',
            userId: 'user-1',
            reminderDelayMs:
              ABANDONED_CART.FIRST_REMINDER_HOURS * 60 * 60 * 1000,
          },
        ],
        signal: 'cartActivity',
      });
      expect(call.signalArgs[0].updatedAtMs).toBeGreaterThanOrEqual(before);
      expect(temporal.signal).not.toHaveBeenCalled();
    },
  );

  it('ignores cart activity of a guest (no userId) or without a cart', async () => {
    await handle(
      event('shopper.cart_item_added', { id: 'a', cartId: 'cart-1' }),
    );
    await handle(
      event('shopper.cart_item_added', { id: 'a', userId: 'user-1' }),
    );

    expect(temporal.signalWithStart).not.toHaveBeenCalled();
  });

  it('closes the workflow on cart.cleared', async () => {
    await handle(
      event('cart.cleared', { cartId: 'cart-1', userId: 'u', itemCount: 2 }),
    );

    expect(temporal.signal).toHaveBeenCalledWith(
      'cart-recovery:cart-1',
      'cartClosed',
    );
    expect(temporal.signalWithStart).not.toHaveBeenCalled();
  });

  it('closes the workflow of the consumed cart on order.placed', async () => {
    await handle(event('order.placed', { orderId: 'o-1', cartId: 'cart-1' }));

    expect(temporal.signal).toHaveBeenCalledWith(
      'cart-recovery:cart-1',
      'cartClosed',
    );
  });

  it('ignores an order.placed without a cartId (published before it was added)', async () => {
    await handle(event('order.placed', { orderId: 'o-1' }));

    expect(temporal.signal).not.toHaveBeenCalled();
  });

  it('treats closing a workflow that is not running as success', async () => {
    temporal.signal.mockResolvedValue(false);

    await expect(
      handle(event('cart.cleared', { cartId: 'cart-1', userId: 'u' })),
    ).resolves.toBeUndefined();
  });

  it('throws when Temporal is unreachable, so the queue retries', async () => {
    temporal.signalWithStart.mockRejectedValue(new Error('ECONNREFUSED'));
    temporal.signal.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(
      handle(
        event('shopper.cart_item_added', { userId: 'u', cartId: 'cart-1' }),
      ),
    ).rejects.toThrow('ECONNREFUSED');
    await expect(
      handle(event('cart.cleared', { cartId: 'cart-1', userId: 'u' })),
    ).rejects.toThrow('ECONNREFUSED');
  });

  it('dead-letters an event type it does not handle', async () => {
    await expect(
      handle(event('cart.reminder_sent', { cartId: 'cart-1' })),
    ).rejects.toThrow(PermanentConsumerError);
  });
});
