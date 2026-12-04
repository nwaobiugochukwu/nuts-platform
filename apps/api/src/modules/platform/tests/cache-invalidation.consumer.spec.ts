import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { fakeRabbit } from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { CacheInvalidationConsumer } from '../consumers/cache-invalidation.consumer';
import { cacheInvalidationFor } from '../utils/cache-invalidation-keys.util';

describe('CacheInvalidationConsumer', () => {
  let rabbit: ReturnType<typeof fakeRabbit>;
  let cache: {
    isAvailable: jest.Mock;
    delMany: jest.Mock;
    delByPattern: jest.Mock;
  };
  let consumer: CacheInvalidationConsumer;

  const event = (type: string, payload: object, eventId = 'e-1') =>
    buildEnvelope(
      { type, aggregate: { type: 'product', id: 'p-1' }, payload },
      { eventId },
    );

  const handle = async (raw: unknown) => {
    await consumer.onModuleInit();
    return rabbit.handlerFor(RABBITMQ_QUEUES.CACHE_INVALIDATION)(raw);
  };

  beforeEach(() => {
    rabbit = fakeRabbit();
    cache = {
      isAvailable: jest.fn().mockReturnValue(true),
      delMany: jest.fn().mockResolvedValue(undefined),
      delByPattern: jest.fn().mockResolvedValue(undefined),
    };
    consumer = new CacheInvalidationConsumer(rabbit.rabbit, cache as never);
  });

  it('listens on its own queue', async () => {
    await consumer.onModuleInit();
    expect(rabbit.consume).toHaveBeenCalledWith(
      'q.nuts.cache-invalidation',
      expect.any(Function),
    );
  });

  it('deletes exactly the keys and prefixes the mapping names', async () => {
    const payload = {
      productId: 'p-1',
      slugs: ['a'],
      vendorStoreSlug: 'acme',
    };
    await handle(event('product.updated', payload));

    const plan = cacheInvalidationFor('product.updated', payload);
    expect(cache.delMany).toHaveBeenCalledTimes(1);
    expect(cache.delMany).toHaveBeenCalledWith(plan.keys);
    expect(cache.delByPattern.mock.calls.map(([p]) => p)).toEqual(
      plan.patterns,
    );
  });

  it('deletes the cart and first-order flag when an order is placed', async () => {
    await handle(event('order.placed', { orderId: 'o-1', userId: 'u-1' }));
    expect(cache.delMany).toHaveBeenCalledWith([
      'user:cart:v3:u-1',
      'user:has-prior-orders:u-1',
    ]);
    expect(cache.delByPattern).not.toHaveBeenCalled();
  });

  it('is harmless when the same event is delivered twice', async () => {
    const raw = event('category.changed', { categoryId: 'c-1' });
    await handle(raw);
    await handle(raw);

    // Two identical, idempotent deletions; nothing else happens.
    expect(cache.delByPattern).toHaveBeenCalledTimes(4);
    expect(cache.delByPattern.mock.calls.slice(0, 2)).toEqual(
      cache.delByPattern.mock.calls.slice(2),
    );
  });

  it('does not touch the cache when the event names nothing to clear', async () => {
    await handle(event('order.placed', { orderId: 'o-1', userId: null }));
    expect(cache.delMany).not.toHaveBeenCalled();
    expect(cache.delByPattern).not.toHaveBeenCalled();
  });

  it('fails the message (so it is retried) when the cache is not reachable', async () => {
    cache.isAvailable.mockReturnValue(false);
    await expect(
      handle(event('category.changed', { categoryId: 'c-1' })),
    ).rejects.toThrow(/Cache unavailable/);
    expect(cache.delByPattern).not.toHaveBeenCalled();
  });

  it('sends a malformed fact or a foreign event type to the dead-letter queue as permanent', async () => {
    await expect(handle(event('product.updated', {}))).rejects.toMatchObject({
      name: 'PermanentConsumerError',
    });
    await expect(
      handle(event('order.shipped', { orderId: 'o-1' })),
    ).rejects.toMatchObject({ name: 'PermanentConsumerError' });
    await expect(handle({ not: 'an envelope' })).rejects.toMatchObject({
      name: 'PermanentConsumerError',
    });
  });
});
