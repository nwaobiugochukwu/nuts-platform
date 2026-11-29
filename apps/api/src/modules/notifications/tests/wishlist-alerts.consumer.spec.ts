import {
  NotificationPriority,
  NotificationType,
  Prisma,
  ROLE,
} from '@prisma/client';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import {
  fakeRabbit,
  withRole,
} from '@api/infrastructure/messaging/rabbitmq/consumer-harness-spec';
import { WishlistAlertsConsumer } from '../consumers/wishlist-alerts.consumer';

const message = (routingKey: string) => ({ fields: { routingKey } });

describe('WishlistAlertsConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let prisma: any;
  let notifications: { create: jest.Mock };
  let consumer: WishlistAlertsConsumer;

  const product = { id: 'p1', name: 'Test Bag', slug: 'test-bag' };
  const wishlistItem = {
    id: 'wi1',
    userId: 'user-1',
    lastObservedAt: new Date('2026-01-01T00:00:00Z'),
    lastObservedStock: 0,
  };

  beforeEach(() => {
    harness = fakeRabbit();
    prisma = {
      product: { findFirst: jest.fn().mockResolvedValue(product) },
      wishlistItem: {
        findMany: jest.fn().mockResolvedValue([wishlistItem]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    notifications = { create: jest.fn().mockResolvedValue(undefined) };
    consumer = new WishlistAlertsConsumer(
      harness.rabbit,
      prisma as never,
      notifications as never,
    );
    jest
      .spyOn((consumer as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  async function handle(payload: unknown, routingKey: string) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.WISHLIST_ALERTS)(
      payload,
      message(routingKey),
    );
  }

  describe('price drop', () => {
    const payload = { productId: 'p1', oldPrice: '5000', newPrice: '3500' };

    it('sends a PRICE_DROP notification to each user who wishlisted the item', async () => {
      await handle(payload, DomainEvents.PRODUCT_PRICE_CHANGED);

      expect(notifications.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          role: ROLE.USER,
          type: NotificationType.PRICE_DROP,
          priority: NotificationPriority.MEDIUM,
          link: '/product/test-bag',
          dedupeKey: expect.stringContaining('wishlist:wi1:price-drop:'),
          metadata: expect.objectContaining({ productId: 'p1' }),
        }),
      );
    });

    it('updates the lastObservedPrice on the wishlist item', async () => {
      await handle(payload, DomainEvents.PRODUCT_PRICE_CHANGED);

      expect(prisma.wishlistItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'wi1',
            lastObservedAt: wishlistItem.lastObservedAt,
          },
          data: expect.objectContaining({
            lastObservedPrice: new Prisma.Decimal('3500'),
          }),
        }),
      );
    });

    it('skips when the new price is not lower than the old price', async () => {
      await handle(
        { productId: 'p1', oldPrice: '3000', newPrice: '3500' },
        DomainEvents.PRODUCT_PRICE_CHANGED,
      );

      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('skips when the product is not found', async () => {
      prisma.product.findFirst.mockResolvedValue(null);

      await handle(payload, DomainEvents.PRODUCT_PRICE_CHANGED);

      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('swallows a notification failure and continues', async () => {
      notifications.create.mockRejectedValue(new Error('db down'));

      await expect(
        handle(payload, DomainEvents.PRODUCT_PRICE_CHANGED),
      ).resolves.toBeUndefined();
    });
  });

  describe('restocked', () => {
    const payload = { productId: 'p1' };

    it('sends a RESTOCKED notification to each user who wishlisted the out-of-stock item', async () => {
      await handle(payload, DomainEvents.PRODUCT_RESTOCKED);

      expect(notifications.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          role: ROLE.USER,
          type: NotificationType.RESTOCKED,
          priority: NotificationPriority.MEDIUM,
          link: '/product/test-bag',
          dedupeKey: expect.stringContaining('wishlist:wi1:restocked:'),
          metadata: expect.objectContaining({ productId: 'p1' }),
        }),
      );
    });

    it('skips when the product is not found', async () => {
      prisma.product.findFirst.mockResolvedValue(null);

      await handle(payload, DomainEvents.PRODUCT_RESTOCKED);

      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('swallows a notification failure and continues', async () => {
      notifications.create.mockRejectedValue(new Error('db down'));

      await expect(
        handle(payload, DomainEvents.PRODUCT_RESTOCKED),
      ).resolves.toBeUndefined();
    });
  });

  it('ignores a message with no productId', async () => {
    await handle(
      { oldPrice: '500', newPrice: '300' },
      DomainEvents.PRODUCT_PRICE_CHANGED,
    );

    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('ignores an unknown routing key', async () => {
    await handle({ productId: 'p1' }, 'product.something_else');

    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('does not consume in the jobs program', async () => {
    await withRole('scheduler', () => consumer.onModuleInit());
    expect(harness.consume).not.toHaveBeenCalled();
  });
});
