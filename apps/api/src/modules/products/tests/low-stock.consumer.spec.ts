import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import {
  fakeRabbit,
  withRole,
} from '@api/infrastructure/messaging/rabbitmq/consumer-harness-spec';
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

  let publishMock: jest.Mock;

  beforeEach(() => {
    harness = fakeRabbit();
    publishMock = jest.fn().mockResolvedValue(undefined);
    (harness.rabbit as any).publish = publishMock;
    prisma = {
      product: { findFirst: jest.fn().mockResolvedValue(product) },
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
      notifications as never,
      preferencesService as never,
    );
    jest
      .spyOn((consumer as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  async function handle(payload: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.PRODUCT_ALERTS)(payload, {});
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
    expect(publishMock).toHaveBeenCalledWith(
      RABBITMQ_QUEUES.EMAILS,
      expect.objectContaining({
        to: 'vendor@test.com',
        type: 'low_stock_alert',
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
    expect(publishMock).not.toHaveBeenCalled();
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

  it('ignores a message with no productId', async () => {
    await handle({ currentStock: 2 });

    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('swallows a notification failure and still sends the email', async () => {
    notifications.create.mockRejectedValue(new Error('db down'));

    await expect(
      handle({ productId: 'p1', currentStock: 2 }),
    ).resolves.toBeUndefined();

    expect(publishMock).toHaveBeenCalled();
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
    );

    await noNotifConsumer.onModuleInit();
    await harness.handlerFor(RABBITMQ_QUEUES.PRODUCT_ALERTS)(
      { productId: 'p1', currentStock: 2 },
      {},
    );

    expect(publishMock).toHaveBeenCalled();
  });

  it('sends email even when preferences service is not injected', async () => {
    const noPrefsConsumer = new LowStockConsumer(
      harness.rabbit,
      prisma as never,
      emailTemplates as never,
      redis as never,
      notifications as never,
    );

    await noPrefsConsumer.onModuleInit();
    await harness.handlerFor(RABBITMQ_QUEUES.PRODUCT_ALERTS)(
      { productId: 'p1', currentStock: 2 },
      {},
    );

    expect(publishMock).toHaveBeenCalled();
  });

  it('does not consume in the jobs program', async () => {
    await withRole('scheduler', () => consumer.onModuleInit());
    expect(harness.consume).not.toHaveBeenCalled();
  });
});
