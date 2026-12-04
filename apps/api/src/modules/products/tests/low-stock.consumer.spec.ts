import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  RABBITMQ_QUEUES,
  RABBITMQ_ROUTING_KEYS,
} from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { LowStockConsumer } from '../consumers/low-stock.consumer';

describe('LowStockConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let prisma: any;
  let emailTemplates: { lowStockAlert: jest.Mock };
  let redis: { get: jest.Mock; set: jest.Mock };
  let notifications: { create: jest.Mock };
  let preferencesService: { canSend: jest.Mock };
  let consumer: LowStockConsumer;

  const product = {
    id: 'p1',
    name: 'Canvas Bag',
    vendor: { id: 'vendor-1', email: 'vendor@test.com', storeName: 'BagCo' },
  };

  let runner: FakeTransactionRunner;
  let idempotency: ReturnType<typeof fakeProcessed>;
  /** The email commands written to the outbox. */
  const emails = () =>
    runner.emitted.filter(
      (e) => e.eventType === RABBITMQ_ROUTING_KEYS.EMAIL_DISPATCH,
    );

  beforeEach(() => {
    harness = fakeRabbit();
    runner = new FakeTransactionRunner();
    idempotency = fakeProcessed();
    prisma = {
      product: {
        findFirst: jest.fn().mockResolvedValue(product),
        findUnique: jest.fn().mockResolvedValue({ stock: 3 }),
      },
      productVariant: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    emailTemplates = { lowStockAlert: jest.fn().mockReturnValue('<html>') };
    redis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
    };
    notifications = { create: jest.fn().mockResolvedValue(undefined) };
    preferencesService = { canSend: jest.fn().mockResolvedValue(true) };
    consumer = new LowStockConsumer(
      harness.rabbit,
      prisma as never,
      emailTemplates as never,
      redis as never,
      runner as never,
      idempotency.processed,
      notifications as never,
      preferencesService as never,
    );
    jest
      .spyOn((consumer as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  const lowStockEvent = (payload: Record<string, unknown>, eventId = 'e-1') =>
    buildEnvelope(
      {
        type: DomainEvents.PRODUCT_LOW_STOCK_DETECTED,
        aggregate: { type: 'product', id: 'p1' },
        payload: payload as never,
      },
      { eventId },
    );
  const reservedEvent = (payload: Record<string, unknown>, eventId = 'e-r') =>
    buildEnvelope(
      {
        type: DomainEvents.STOCK_RESERVED,
        aggregate: { type: 'product', id: 'p1' },
        payload: payload as never,
      },
      { eventId },
    );

  async function handle(payload: Record<string, unknown>) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.PRODUCT_ALERTS)(
      lowStockEvent(payload),
    );
  }

  it('sends an in-app notification and email to the vendor', async () => {
    await handle({ productId: 'p1', currentStock: 3 });

    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'vendor-1',
        type: 'LOW_STOCK_ALERT',
        priority: 'HIGH',
      }),
    );
    // The email is a command in the outbox (never a direct broker publish).
    expect(emails()).toHaveLength(1);
    expect(emails()[0].payload).toEqual(
      expect.objectContaining({
        to: 'vendor@test.com',
        type: 'low_stock_alert',
        subject: 'Low Stock Alert - Canvas Bag',
      }),
    );
  });

  it('marks the item as sent in Redis to avoid duplicate alerts', async () => {
    await handle({ productId: 'p1', currentStock: 2 });

    expect(redis.set).toHaveBeenCalledWith(
      'lowstock:product:p1',
      'sent',
      'EX',
      expect.any(Number),
    );
  });

  it('skips the alert if Redis shows it was already sent', async () => {
    redis.get.mockResolvedValue('sent');

    await handle({ productId: 'p1', currentStock: 2 });

    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('skips when the product is not found', async () => {
    prisma.product.findFirst.mockResolvedValue(null);

    await handle({ productId: 'missing', currentStock: 1 });

    expect(notifications.create).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('skips the email when the vendor has opted out of inventory alerts', async () => {
    preferencesService.canSend.mockResolvedValue(false);

    await handle({ productId: 'p1', currentStock: 2 });

    expect(notifications.create).toHaveBeenCalled();
    expect(emails()).toHaveLength(0);
  });

  it('resolves a variant name from the variant options', async () => {
    prisma.productVariant.findUnique.mockResolvedValue({
      options: [{ value: 'Red' }, { value: 'Large' }],
    });

    await handle({ productId: 'p1', currentStock: 1, variantId: 'v1' });

    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ variantName: 'Red, Large' }),
      }),
    );
  });

  it('uses a variant-scoped dedup key when variantId is present', async () => {
    await handle({ productId: 'p1', currentStock: 1, variantId: 'v1' });

    expect(redis.set).toHaveBeenCalledWith(
      'lowstock:variant:v1',
      'sent',
      'EX',
      expect.any(Number),
    );
  });

  it('rejects a message with no productId (permanent: it can never succeed)', async () => {
    await expect(handle({ currentStock: 2 })).rejects.toThrow(/no productId/);
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('skips a redelivered event', async () => {
    idempotency = fakeProcessed(['e-1']);
    (consumer as any).processed = idempotency.processed;
    await handle({ productId: 'p1', currentStock: 2 });
    expect(notifications.create).not.toHaveBeenCalled();
    expect(emails()).toHaveLength(0);
  });

  describe('stock.reserved (checkout took stock)', () => {
    const run = async (payload: Record<string, unknown>) => {
      await consumer.onModuleInit();
      await harness.handlerFor(RABBITMQ_QUEUES.PRODUCT_ALERTS)(
        reservedEvent({
          productId: 'p1',
          quantity: 1,
          orderId: 'o1',
          ...payload,
        }),
      );
    };

    it.each([
      [6, false],
      [5, true],
      [1, true],
    ])('with %i left publishes low stock: %s', async (stock, expected) => {
      prisma.product.findFirst.mockResolvedValue({ lowStockThreshold: 5 });
      prisma.product.findUnique.mockResolvedValue({ stock });
      await run({});
      const types = runner.published.map((e) => e.type);
      expect(types).toEqual(
        expected ? [DomainEvents.PRODUCT_LOW_STOCK_DETECTED] : [],
      );
      if (expected) {
        expect(runner.published[0].payload).toEqual({
          productId: 'p1',
          currentStock: stock,
        });
      }
    });

    it('publishes out of stock when nothing is left', async () => {
      prisma.product.findFirst.mockResolvedValue({ lowStockThreshold: 5 });
      prisma.product.findUnique.mockResolvedValue({ stock: 0 });
      await run({});
      expect(runner.published.map((e) => e.type)).toEqual([
        DomainEvents.PRODUCT_OUT_OF_STOCK,
      ]);
    });

    it("uses the product's own threshold, and a variant's own stock", async () => {
      prisma.product.findFirst.mockResolvedValue({ lowStockThreshold: 10 });
      prisma.productVariant.findUnique.mockResolvedValue({ stock: 9 });
      await run({ variantId: 'v1' });
      expect(runner.published).toHaveLength(1);
      expect(runner.published[0].payload).toEqual({
        productId: 'p1',
        currentStock: 9,
        variantId: 'v1',
      });
    });

    it('does nothing for a product that is gone', async () => {
      prisma.product.findFirst.mockResolvedValue(null);
      await run({});
      expect(runner.published).toHaveLength(0);
    });
  });

  it('swallows a notification failure and still sends the email', async () => {
    notifications.create.mockRejectedValue(new Error('db down'));

    await expect(
      handle({ productId: 'p1', currentStock: 2 }),
    ).resolves.toBeUndefined();

    expect(emails()).toHaveLength(1);
  });

  it('resolves a variant name from object-shaped options', async () => {
    prisma.productVariant.findUnique.mockResolvedValue({
      options: { size: 'Large', color: 'Blue' },
    });

    await handle({ productId: 'p1', currentStock: 1, variantId: 'v1' });

    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ variantName: 'Large, Blue' }),
      }),
    );
  });

  it('omits variantName when options resolve to nothing', async () => {
    prisma.productVariant.findUnique.mockResolvedValue({ options: null });

    await handle({ productId: 'p1', currentStock: 1, variantId: 'v1' });

    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ variantName: undefined }),
      }),
    );
  });

  it('still sends the email when notifications service is not injected', async () => {
    const noNotifConsumer = new LowStockConsumer(
      harness.rabbit,
      prisma as never,
      emailTemplates as never,
      redis as never,
      runner as never,
      idempotency.processed,
    );

    await noNotifConsumer.onModuleInit();
    await harness.handlerFor(RABBITMQ_QUEUES.PRODUCT_ALERTS)(
      lowStockEvent({ productId: 'p1', currentStock: 2 }),
    );

    expect(emails()).toHaveLength(1);
  });

  it('sends email even when preferences service is not injected', async () => {
    const noPrefsConsumer = new LowStockConsumer(
      harness.rabbit,
      prisma as never,
      emailTemplates as never,
      redis as never,
      runner as never,
      idempotency.processed,
      notifications as never,
    );

    await noPrefsConsumer.onModuleInit();
    await harness.handlerFor(RABBITMQ_QUEUES.PRODUCT_ALERTS)(
      lowStockEvent({ productId: 'p1', currentStock: 2 }),
    );

    expect(emails()).toHaveLength(1);
  });
});
