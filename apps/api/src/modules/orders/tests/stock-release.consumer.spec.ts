import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { StockReleaseConsumer } from '../consumers/stock-release.consumer';

describe('StockReleaseConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let idempotency: ReturnType<typeof fakeProcessed>;
  let tx: any;
  let runner: FakeTransactionRunner;
  let consumer: StockReleaseConsumer;
  /** Whether the order still has its stock deducted: the conditional claim only succeeds once. */
  let stockRestored: boolean;

  const event = (type: string, payload: object, eventId = 'e-1') =>
    buildEnvelope(
      { type, aggregate: { type: 'order', id: 'ord-1' }, payload },
      { eventId },
    );

  const build = (processed = idempotency.processed) => {
    consumer = new StockReleaseConsumer(
      harness.rabbit,
      runner as never,
      processed,
    );
    jest
      .spyOn((consumer as any).logger, 'warn')
      .mockImplementation(() => undefined);
  };

  beforeEach(() => {
    harness = fakeRabbit();
    idempotency = fakeProcessed();
    stockRestored = false;
    tx = {
      order: {
        updateMany: jest.fn(() => {
          if (stockRestored) return Promise.resolve({ count: 0 });
          stockRestored = true;
          return Promise.resolve({ count: 1 });
        }),
      },
      orderItem: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'oi-1', productId: 'p1', variantId: null, quantity: 2 },
          { id: 'oi-2', productId: 'p2', variantId: 'var-2', quantity: 1 },
        ]),
      },
      stockHistory: {
        create: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
      product: { findUnique: jest.fn().mockResolvedValue(null) },
      productVariant: { findUnique: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn(),
    };
    tx.$queryRaw.mockImplementation(() =>
      Promise.resolve([{ id: 'x', productId: 'p', oldStock: 1, newStock: 2 }]),
    );
    runner = new FakeTransactionRunner(tx);
    build();
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.STOCK_RELEASE)(raw);
  }

  it.each([
    ['order.cancelled', { orderId: 'ord-1', previousStatus: 'PENDING' }],
    ['order.cancelled', { orderId: 'ord-1', previousStatus: 'CONFIRMED' }],
    ['order.cancelled', { orderId: 'ord-1', previousStatus: 'PROCESSING' }],
    ['order.expired', { orderId: 'ord-1', previousStatus: 'PENDING' }],
    ['order.refunded', { orderId: 'ord-1' }],
    ['order.cancelled', { orderId: 'ord-1' }],
  ])('puts the stock back on %s %j', async (type, payload) => {
    await handle(event(type, payload));

    expect(runner.runs).toEqual(['stock-release.restore']);
    expect(tx.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'ord-1', stockRestored: false },
      data: { stockRestored: true },
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.stockHistory.create).toHaveBeenCalledTimes(2);
    expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
      orderId: 'ord-1',
      adjustment: expect.any(Number),
    });
  });

  it('publishes stock.released for every line, in the same transaction as the restore', async () => {
    tx.$queryRaw
      .mockResolvedValueOnce([{ productId: 'p1', oldStock: 3, newStock: 5 }])
      .mockResolvedValueOnce([{ productId: 'p2', oldStock: 0, newStock: 1 }]);

    await handle(
      event('order.cancelled', { orderId: 'ord-1', previousStatus: 'PENDING' }),
    );

    expect(runner.published).toEqual([
      expect.objectContaining({
        type: 'stock.released',
        aggregate: { type: 'product', id: 'p1' },
        payload: { productId: 'p1', quantity: 2, orderId: 'ord-1' },
      }),
      expect.objectContaining({
        type: 'stock.released',
        aggregate: { type: 'product', id: 'p2' },
        payload: {
          productId: 'p2',
          variantId: 'var-2',
          quantity: 1,
          orderId: 'ord-1',
        },
      }),
    ]);
  });

  it('publishes nothing when the restore fails (the retry does the whole job)', async () => {
    runner.discardOnRollback = true;
    tx.stockHistory.create.mockRejectedValue(new Error('boom'));

    await expect(
      handle(
        event('order.cancelled', {
          orderId: 'ord-1',
          previousStatus: 'PENDING',
        }),
      ),
    ).rejects.toThrow('boom');

    expect(runner.published).toEqual([]);
  });

  it('publishes nothing for a repeated event (the stock was already restored)', async () => {
    const raw = event('order.cancelled', {
      orderId: 'ord-1',
      previousStatus: 'PENDING',
    });
    await handle(raw);
    runner.published.length = 0;
    await handle(
      event(
        'order.cancelled',
        { orderId: 'ord-1', previousStatus: 'PENDING' },
        'e-2',
      ),
    );
    expect(runner.published).toEqual([]);
  });

  it('describes a refund restore and a cancellation restore differently in the stock history', async () => {
    await handle(event('order.refunded', { orderId: 'ord-1' }));
    expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
      description: 'Stock restored after Paystack refund processed',
      reason: 'ORDER_REFUNDED',
    });

    stockRestored = false;
    tx.stockHistory.create.mockClear();
    await handle(event('order.cancelled', { orderId: 'ord-1' }, 'e-2'));
    expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
      description: 'Stock restored after order cancellation',
      reason: 'ORDER_CANCELLED',
    });
  });

  it('restores once for a redelivered event (skipped by event id)', async () => {
    await handle(event('order.cancelled', { orderId: 'ord-1' }));
    build(fakeProcessed(['e-1']).processed);
    harness.consumers.length = 0;
    await handle(event('order.cancelled', { orderId: 'ord-1' }));

    expect(tx.stockHistory.create).toHaveBeenCalledTimes(2);
  });

  it('restores once even when two different events arrive for the same order (the claim is the guard)', async () => {
    await handle(event('order.cancelled', { orderId: 'ord-1' }, 'e-1'));
    await handle(event('order.refunded', { orderId: 'ord-1' }, 'e-2'));

    expect(tx.order.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.stockHistory.create).toHaveBeenCalledTimes(2);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('restores nothing for an order that was already restored', async () => {
    stockRestored = true;

    await handle(event('order.expired', { orderId: 'ord-1' }));

    expect(tx.orderItem.findMany).not.toHaveBeenCalled();
    expect(tx.stockHistory.create).not.toHaveBeenCalled();
  });

  it('restores nothing for a cancellation from a status that holds no reserved stock', async () => {
    await handle(
      event('order.cancelled', { orderId: 'ord-1', previousStatus: 'SHIPPED' }),
    );

    expect(runner.runs).toEqual([]);
    expect(tx.stockHistory.create).not.toHaveBeenCalled();
  });

  it('a failure rolls back the claim and goes back to the queue, so the retry restores the stock', async () => {
    runner.discardOnRollback = true;
    tx.$queryRaw.mockResolvedValueOnce([]); // the first item cannot be restored

    await expect(
      handle(event('order.cancelled', { orderId: 'ord-1' })),
    ).rejects.toThrow(/Unable to restore stock/);
  });

  it.each([
    ['another event type', event('order.shipped', { orderId: 'ord-1' })],
    ['a message that is not an envelope', { orderId: 'ord-1' }],
    ['an event with no order id', event('order.cancelled', {})],
  ])('dead-letters %s at once', async (_label, raw) => {
    await expect(handle(raw)).rejects.toMatchObject({
      name: 'PermanentConsumerError',
    });
    expect(tx.stockHistory.create).not.toHaveBeenCalled();
  });

  it('consumes in the worker program, on its own queue', async () => {
    await consumer.onModuleInit();
    expect(harness.consume).toHaveBeenCalledWith(
      RABBITMQ_QUEUES.STOCK_RELEASE,
      expect.any(Function),
    );
  });
});
