import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { VoucherReleaseConsumer } from '../consumers/voucher-release.consumer';

describe('VoucherReleaseConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let idempotency: ReturnType<typeof fakeProcessed>;
  let tx: any;
  let runner: FakeTransactionRunner;
  let consumer: VoucherReleaseConsumer;
  /** One redemption of code-1 by user-1 on ord-1; releasing removes it, like the real util. */
  let usages: Array<{ id: string; discountCodeId: string; userId: string }>;

  const event = (type: string, payload: object, eventId = 'e-1') =>
    buildEnvelope(
      { type, aggregate: { type: 'order', id: 'ord-1' }, payload },
      { eventId },
    );

  const build = (processed = idempotency.processed) => {
    consumer = new VoucherReleaseConsumer(
      harness.rabbit,
      runner as never,
      processed,
    );
  };

  beforeEach(() => {
    harness = fakeRabbit();
    idempotency = fakeProcessed();
    usages = [{ id: 'use-1', discountCodeId: 'code-1', userId: 'user-1' }];
    tx = {
      discountCodeUsage: {
        findMany: jest.fn(() => Promise.resolve([...usages])),
        deleteMany: jest.fn(({ where }: any) => {
          const before = usages.length;
          usages = usages.filter((u) => u.id !== where.id);
          return Promise.resolve({ count: before - usages.length });
        }),
      },
      discountCode: { updateMany: jest.fn() },
      discountCodeClaim: {
        updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
      },
      discountCodeUserUsage: { updateMany: jest.fn() },
    };
    runner = new FakeTransactionRunner(tx);
    build();
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.VOUCHER_RELEASE)(raw);
  }

  it.each([
    'order.cancelled',
    'order.expired',
    'order.refunded',
    'payment.failed',
  ])('gives the discount usage back on %s', async (type) => {
    await handle(event(type, { orderId: 'ord-1' }));

    expect(runner.runs).toEqual(['voucher-release.release']);
    expect(tx.discountCodeUsage.findMany).toHaveBeenCalledWith({
      where: { orderId: 'ord-1' },
      select: { id: true, discountCodeId: true, userId: true },
    });
    expect(tx.discountCode.updateMany).toHaveBeenCalledWith({
      where: { id: 'code-1', usageCount: { gt: 0 } },
      data: { usageCount: { decrement: 1 } },
    });
    expect(tx.discountCodeClaim.updateMany).toHaveBeenCalledWith({
      where: {
        discountCodeId: 'code-1',
        userId: 'user-1',
        orderId: 'ord-1',
        status: 'REDEEMED',
      },
      data: { status: 'RELEASED' },
    });
    expect(tx.discountCodeUserUsage.updateMany).toHaveBeenCalledTimes(1);
  });

  it('publishes the release facts in the release transaction: usage released, voucher released', async () => {
    await handle(event('order.cancelled', { orderId: 'ord-1' }));

    expect(runner.published).toEqual([
      {
        type: 'discount.usage_released',
        aggregate: { type: 'discount', id: 'code-1' },
        payload: { discountId: 'code-1', userId: 'user-1', orderId: 'ord-1' },
      },
      {
        type: 'voucher.released',
        aggregate: { type: 'discount', id: 'code-1' },
        payload: {
          discountId: 'code-1',
          userId: 'user-1',
          reason: 'ORDER_RELEASED',
          orderId: 'ord-1',
        },
      },
    ]);
  });

  it('announces no voucher release when the order used a plain code (no claim went back)', async () => {
    tx.discountCodeClaim.updateMany.mockResolvedValue({ count: 0 });

    await handle(event('order.cancelled', { orderId: 'ord-1' }));

    expect(runner.published.map((e) => e.type)).toEqual([
      'discount.usage_released',
    ]);
  });

  it('a second event for the same order announces nothing more', async () => {
    await handle(event('payment.failed', { orderId: 'ord-1' }, 'e-1'));
    await handle(event('order.expired', { orderId: 'ord-1' }, 'e-2'));

    expect(
      runner.published.filter((e) => e.type === 'discount.usage_released'),
    ).toHaveLength(1);
  });

  it('releases once for a redelivered event (skipped by event id)', async () => {
    await handle(event('order.cancelled', { orderId: 'ord-1' }));
    build(fakeProcessed(['e-1']).processed);
    harness.consumers.length = 0;
    await handle(event('order.cancelled', { orderId: 'ord-1' }));

    expect(tx.discountCode.updateMany).toHaveBeenCalledTimes(1);
  });

  it('releases once when several events arrive for the same order (the usage row is the key)', async () => {
    await handle(event('payment.failed', { orderId: 'ord-1' }, 'e-1'));
    await handle(event('order.expired', { orderId: 'ord-1' }, 'e-2'));

    expect(tx.discountCode.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.discountCodeUserUsage.updateMany).toHaveBeenCalledTimes(1);
  });

  it('does nothing for an order that used no discount', async () => {
    usages = [];

    await handle(event('order.cancelled', { orderId: 'ord-1' }));

    expect(tx.discountCode.updateMany).not.toHaveBeenCalled();
  });

  it('a failure goes back to the queue to be retried', async () => {
    tx.discountCodeUsage.findMany.mockRejectedValue(new Error('db down'));

    await expect(
      handle(event('order.cancelled', { orderId: 'ord-1' })),
    ).rejects.toThrow('db down');
  });

  it.each([
    ['another event type', event('order.shipped', { orderId: 'ord-1' })],
    ['a message that is not an envelope', { orderId: 'ord-1' }],
    ['an event with no order id', event('payment.failed', {})],
  ])('dead-letters %s at once', async (_label, raw) => {
    await expect(handle(raw)).rejects.toMatchObject({
      name: 'PermanentConsumerError',
    });
    expect(tx.discountCode.updateMany).not.toHaveBeenCalled();
  });

  it('consumes in the worker program, on its own queue', async () => {
    await consumer.onModuleInit();
    expect(harness.consume).toHaveBeenCalledWith(
      RABBITMQ_QUEUES.VOUCHER_RELEASE,
      expect.any(Function),
    );
  });
});
