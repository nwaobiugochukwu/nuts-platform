import {
  NotificationPriority,
  NotificationType,
  Prisma,
  ROLE,
} from '@prisma/client';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import {
  WISHLIST_CHUNK_SIZE,
  WISHLIST_TIME_BUDGET_MS,
} from '../constants/wishlist-alerts.constants';
import { WishlistAlertsConsumer } from '../consumers/wishlist-alerts.consumer';

interface Row {
  id: string;
  userId: string;
  productId: string;
  variantId: string | null;
  lastObservedAt: Date;
  lastObservedStock: number | null;
  lastObservedPrice: Prisma.Decimal | null;
}

describe('WishlistAlertsConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let idempotency: ReturnType<typeof fakeProcessed>;
  let runner: FakeTransactionRunner;
  let prisma: any;
  let rows: Row[];
  /** dedupeKey -> userId: stands in for the notifications table (unique dedupeKey). */
  let notified: Map<string, string>;
  let create: jest.Mock;
  let consumer: WishlistAlertsConsumer;
  let product: Record<string, unknown> | null;

  const T0 = new Date('2026-01-01T00:00:00Z');
  const makeRows = (
    n: number,
    over: Partial<Row> = {},
    productId = 'p1',
  ): Row[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `w-${String(i).padStart(5, '0')}`,
      userId: `u-${String(i).padStart(5, '0')}`,
      productId,
      variantId: null,
      lastObservedAt: T0,
      lastObservedStock: 0,
      lastObservedPrice: new Prisma.Decimal('5000'),
      ...over,
    }));

  const priceEvent = (payload: Record<string, unknown> = {}, eventId = 'e-1') =>
    buildEnvelope(
      {
        type: DomainEvents.PRODUCT_PRICE_CHANGED,
        aggregate: { type: 'product', id: 'p1' },
        payload: {
          productId: 'p1',
          oldPrice: '5000',
          newPrice: '3500',
          ...payload,
        } as never,
      },
      { eventId },
    );
  const restockEvent = (
    payload: Record<string, unknown> = {},
    eventId = 'e-1',
  ) =>
    buildEnvelope(
      {
        type: DomainEvents.PRODUCT_RESTOCKED,
        aggregate: { type: 'product', id: 'p1' },
        payload: { productId: 'p1', ...payload } as never,
      },
      { eventId },
    );

  const build = () => {
    notified = new Map();
    create = jest.fn((dto: { dedupeKey: string; userId: string }) => {
      if (!notified.has(dto.dedupeKey)) notified.set(dto.dedupeKey, dto.userId);
      return Promise.resolve({});
    });
    product = {
      id: 'p1',
      name: 'Test Bag',
      slug: 'test-bag',
      stock: 10,
      hasVariants: false,
    };
    prisma = {
      product: { findFirst: jest.fn(() => Promise.resolve(product)) },
      productVariant: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { stock: 0 } }),
        findFirst: jest.fn().mockResolvedValue({ stock: 4 }),
      },
      wishlistItem: {
        findMany: jest.fn(({ where, take }) => {
          const after: string | undefined = where.id?.gt;
          const price = where.OR?.find((c: any) => c.lastObservedPrice?.not)
            ?.lastObservedPrice.not as Prisma.Decimal | undefined;
          const variantOr = where.OR?.find((c: any) => 'variantId' in c);
          const found = rows
            .filter((r) => r.productId === where.productId)
            .filter((r) => !after || r.id > after)
            .filter(
              (r) =>
                where.lastObservedStock === undefined ||
                (r.lastObservedStock !== null &&
                  r.lastObservedStock <= where.lastObservedStock.lte),
            )
            .filter(
              (r) =>
                !price ||
                r.lastObservedPrice === null ||
                !r.lastObservedPrice.equals(price),
            )
            .filter(
              (r) =>
                !variantOr ||
                r.variantId === null ||
                where.OR.some((c: any) => c.variantId === r.variantId),
            )
            .sort((a, b) => a.id.localeCompare(b.id))
            .slice(0, take);
          return Promise.resolve(
            found.map((r) => ({
              id: r.id,
              userId: r.userId,
              variantId: r.variantId,
              lastObservedAt: r.lastObservedAt,
              lastObservedStock: r.lastObservedStock,
            })),
          );
        }),
        updateMany: jest.fn(({ where, data }) => {
          const ids: string[] = where.id.in;
          const lte: Date = where.lastObservedAt.lte;
          let count = 0;
          for (const r of rows) {
            if (ids.includes(r.id) && r.lastObservedAt <= lte) {
              Object.assign(r, data);
              count += 1;
            }
          }
          return Promise.resolve({ count });
        }),
      },
    };
    runner = new FakeTransactionRunner();
    consumer = new WishlistAlertsConsumer(
      harness.rabbit,
      prisma as never,
      { create } as never,
      runner as never,
      idempotency.processed,
    );
    for (const level of ['warn', 'log'] as const) {
      jest
        .spyOn((consumer as any).logger, level)
        .mockImplementation(() => undefined);
    }
  };

  beforeEach(() => {
    harness = fakeRabbit();
    idempotency = fakeProcessed();
    rows = makeRows(1);
    build();
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.WISHLIST_ALERTS)(raw);
  }

  /** A clock that advances `step` ms each time the consumer reads it. */
  const useClock = (step: number) => {
    let t = 0;
    jest.spyOn(consumer as any, 'now').mockImplementation(() => (t += step));
  };

  it('registers on its own queue', async () => {
    await consumer.onModuleInit();
    expect(harness.consume).toHaveBeenCalledWith(
      RABBITMQ_QUEUES.WISHLIST_ALERTS,
      expect.any(Function),
    );
  });

  it('rejects an event with no productId, and one it does not handle', async () => {
    await expect(handle(priceEvent({ productId: '' }))).rejects.toThrow(
      /no productId/,
    );
    await expect(
      handle(
        buildEnvelope(
          {
            type: DomainEvents.PRODUCT_CREATED,
            aggregate: { type: 'product', id: 'p1' },
            payload: { productId: 'p1' },
          },
          { eventId: 'x' },
        ),
      ),
    ).rejects.toThrow();
  });

  it('skips a redelivered event', async () => {
    idempotency = fakeProcessed(['e-1']);
    build();
    await handle(priceEvent());
    expect(create).not.toHaveBeenCalled();
  });

  describe('price drop', () => {
    it('sends a PRICE_DROP notification to each user who wishlisted the item', async () => {
      await handle(priceEvent());

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'u-00000',
          role: ROLE.USER,
          type: NotificationType.PRICE_DROP,
          priority: NotificationPriority.MEDIUM,
          link: '/product/test-bag',
          dedupeKey: `wishlist:w-00000:price-drop:${T0.toISOString()}`,
          metadata: expect.objectContaining({ productId: 'p1' }),
        }),
      );
    });

    it('moves the snapshot price forward for the notified rows', async () => {
      await handle(priceEvent());
      expect(rows[0].lastObservedPrice?.toString()).toBe('3500');
      expect(rows[0].lastObservedAt.getTime()).toBeGreaterThan(T0.getTime());
    });

    it('does not select rows that already saw the new price (a retry after a partial run)', async () => {
      rows[0].lastObservedPrice = new Prisma.Decimal('3500');
      await handle(priceEvent());
      expect(create).not.toHaveBeenCalled();
    });

    it('notifies rows with no price snapshot', async () => {
      rows[0].lastObservedPrice = null;
      await handle(priceEvent());
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('skips when the new price is not lower than the old price', async () => {
      await handle(priceEvent({ oldPrice: '3000', newPrice: '3500' }));
      expect(create).not.toHaveBeenCalled();
    });

    it('skips when the product is not found', async () => {
      product = null;
      await handle(priceEvent());
      expect(create).not.toHaveBeenCalled();
    });

    it('swallows one notification failure, logs it, and keeps that row for a later event', async () => {
      create.mockRejectedValueOnce(new Error('db down'));
      rows = makeRows(2);
      await expect(handle(priceEvent())).resolves.toBeUndefined();
      expect(notified.size).toBe(1);
      expect(rows[0].lastObservedPrice?.toString()).toBe('5000');
      expect(rows[1].lastObservedPrice?.toString()).toBe('3500');
    });

    it('does not move the snapshot of a row the shopper refreshed meanwhile', async () => {
      const refreshed = new Date(T0.getTime() + 5000);
      const original = prisma.wishlistItem.findMany.getMockImplementation();
      prisma.wishlistItem.findMany.mockImplementationOnce(async (args: any) => {
        const result = await original(args);
        rows[0].lastObservedAt = refreshed; // refreshed after we read it
        return result;
      });
      await handle(priceEvent());
      expect(rows[0].lastObservedPrice?.toString()).toBe('5000');
    });
  });

  describe('restocked', () => {
    it('sends a RESTOCKED notification to each user who saw it out of stock, and records the stock', async () => {
      await handle(restockEvent());

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'u-00000',
          role: ROLE.USER,
          type: NotificationType.RESTOCKED,
          link: '/product/test-bag',
          dedupeKey: `wishlist:w-00000:restocked:${T0.toISOString()}`,
          metadata: expect.objectContaining({ productId: 'p1' }),
        }),
      );
      expect(rows[0].lastObservedStock).toBe(10);
    });

    it('is idempotent: a second run (a retry) notifies nobody again', async () => {
      await handle(restockEvent({}, 'e-1'));
      await handle(restockEvent({}, 'e-2'));
      expect(create).toHaveBeenCalledTimes(1);
      expect(notified.size).toBe(1);
    });

    it('does not say "available again" when it sold out since', async () => {
      product = { ...product, stock: 0 };
      await handle(restockEvent());
      expect(create).not.toHaveBeenCalled();
    });

    it('only reaches shoppers of that variant or of the product as a whole', async () => {
      rows = [
        ...makeRows(1, { variantId: 'v1' }),
        ...makeRows(1, { variantId: 'v2' }).map((r) => ({
          ...r,
          id: 'w-b',
          userId: 'u-b',
        })),
        ...makeRows(1).map((r) => ({ ...r, id: 'w-c', userId: 'u-c' })),
      ];
      await handle(restockEvent({ variantId: 'v1' }));
      expect([...notified.values()].sort()).toEqual(['u-00000', 'u-c']);
      // The variant's own stock is recorded for its shoppers, the product's for the others.
      expect(rows.find((r) => r.variantId === 'v1')?.lastObservedStock).toBe(4);
      expect(rows.find((r) => r.id === 'w-c')?.lastObservedStock).toBe(10);
    });

    it('sums active variants for a product with variants', async () => {
      product = { ...product, hasVariants: true, stock: 0 };
      prisma.productVariant.aggregate.mockResolvedValue({
        _sum: { stock: 7 },
      });
      await handle(restockEvent());
      expect(rows[0].lastObservedStock).toBe(7);
    });

    it('skips when the product is not found', async () => {
      product = null;
      await handle(restockEvent());
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('a popular product (large audience, fake clock)', () => {
    const AUDIENCE = WISHLIST_CHUNK_SIZE * 13 + 17; // 6,517 wishlisters

    const continuationOf = () =>
      runner.published.filter(
        (e) =>
          (e.payload as { continuation?: unknown }).continuation !== undefined,
      );

    const asContinuation = (type: string, payload: any, n: number) =>
      buildEnvelope(
        { type, aggregate: { type: 'product', id: 'p1' }, payload },
        { eventId: `c-${n}` },
      );

    beforeEach(() => {
      rows = makeRows(AUDIENCE);
      build();
    });

    it('with time to spare, handles everyone in chunks in one run and publishes no continuation', async () => {
      useClock(1); // far below the budget
      await handle(priceEvent());
      expect(notified.size).toBe(AUDIENCE);
      expect(
        prisma.wishlistItem.findMany.mock.calls.length,
      ).toBeGreaterThanOrEqual(14);
      expect(prisma.wishlistItem.updateMany).toHaveBeenCalledTimes(14);
      for (const call of prisma.wishlistItem.findMany.mock.calls) {
        expect(call[0].take).toBe(WISHLIST_CHUNK_SIZE);
      }
      expect(continuationOf()).toHaveLength(0);
    });

    it('stops at the budget, publishes a continuation with the cursor, and the chain finishes everyone exactly once', async () => {
      useClock(WISHLIST_TIME_BUDGET_MS + 5_000); // budget is gone after the first chunk
      await handle(priceEvent());

      expect(notified.size).toBe(WISHLIST_CHUNK_SIZE);
      expect(runner.published).toHaveLength(1);
      const first = runner.published[0];
      expect(first.type).toBe(DomainEvents.PRODUCT_PRICE_CHANGED);
      expect(first.payload).toEqual({
        productId: 'p1',
        oldPrice: '5000',
        newPrice: '3500',
        continuation: { resumeAfter: 'w-00499', sequence: 1 },
      });

      // Drain the chain: each continuation does one chunk and hands over.
      let guard = 0;
      while (runner.published.length > 0 && guard < 50) {
        const next = runner.published.shift() as { payload: any };
        guard += 1;
        await handle(
          asContinuation(
            DomainEvents.PRODUCT_PRICE_CHANGED,
            next.payload,
            guard,
          ),
        );
      }
      expect(notified.size).toBe(AUDIENCE);
      // One notification per person: the dedupe keys held, nothing was sent twice.
      expect(create).toHaveBeenCalledTimes(AUDIENCE);
    });

    it('a duplicate continuation resumes from its cursor and sends nothing twice', async () => {
      useClock(1);
      await handle(priceEvent());
      const total = create.mock.calls.length;
      await handle(
        asContinuation(
          DomainEvents.PRODUCT_PRICE_CHANGED,
          {
            productId: 'p1',
            oldPrice: '5000',
            newPrice: '3500',
            continuation: { resumeAfter: 'w-00499', sequence: 1 },
          },
          99,
        ),
      );
      // Everyone already saw the new price, so nobody is selected again.
      expect(create.mock.calls.length).toBe(total);
      expect(notified.size).toBe(AUDIENCE);
    });

    it('restock alerts are time-boxed the same way and carry the variant through', async () => {
      useClock(WISHLIST_TIME_BUDGET_MS + 5_000);
      await handle(restockEvent());
      expect(notified.size).toBe(WISHLIST_CHUNK_SIZE);
      expect(runner.published).toHaveLength(1);
      expect(runner.published[0].type).toBe(DomainEvents.PRODUCT_RESTOCKED);
      expect(runner.published[0].payload).toEqual({
        productId: 'p1',
        continuation: { resumeAfter: 'w-00499', sequence: 1 },
      });
    });

    it('keeps the concurrency of notification creation bounded', async () => {
      let inFlight = 0;
      let peak = 0;
      create.mockImplementation(async (dto: any) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await Promise.resolve();
        notified.set(dto.dedupeKey, dto.userId);
        inFlight -= 1;
        return {};
      });
      useClock(1);
      await handle(priceEvent());
      expect(peak).toBeLessThanOrEqual(20);
      expect(peak).toBeGreaterThan(1);
    });

    it('a continuation that fails to publish fails the run (the queue retries; nothing is lost)', async () => {
      useClock(WISHLIST_TIME_BUDGET_MS + 5_000);
      (runner as any).run = jest
        .fn()
        .mockRejectedValue(new Error('outbox down'));
      await expect(handle(priceEvent())).rejects.toThrow('outbox down');
    });
  });
});
