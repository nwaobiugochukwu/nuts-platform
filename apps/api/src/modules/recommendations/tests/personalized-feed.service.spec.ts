import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  NOT_INTERESTED_EVENT,
  PersonalizedFeedService,
} from '../services/personalized-feed.service';
import { RECOMMENDATION_LIMIT } from '../utils/recommendation.util';

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

const product = (id: string, categoryId = 'c-other', vendorId = 'v-other') => ({
  id,
  name: `Product ${id}`,
  description: 'A fine product',
  categoryId,
  vendorId,
  createdAt: daysAgo(5),
  category: { name: 'Category' },
});

type EventRow = {
  productId?: string | null;
  categoryId?: string | null;
  vendorId?: string | null;
  createdAt?: Date;
};

function build(
  opts: {
    catalog?: ReturnType<typeof product>[];
    durableViews?: Array<{ productId: string; lastViewedAt: Date }>;
    legacyViews?: Array<{ productId: string; createdAt: Date }>;
    dismissed?: string[];
    popular?: string[];
    purchases?: Array<{ productId: string; quantity: number }>;
    /** What the affinity table says goes with the customer's purchases. */
    coPurchased?: Array<{
      productId: string;
      score: number;
      pairCount: number;
    }>;
    clicks?: EventRow[];
  } = {},
) {
  const catalog = opts.catalog ?? [];
  const eventsFor = (where: Record<string, unknown>): EventRow[] => {
    if (where.eventType === NOT_INTERESTED_EVENT)
      return (opts.dismissed ?? []).map((productId) => ({ productId }));
    if (where.eventType === 'CLICK' && where.productId !== null)
      return opts.clicks ?? [];
    return [];
  };
  const prisma = {
    productView: {
      findMany: jest.fn().mockResolvedValue(opts.legacyViews ?? []),
    },
    recentProductView: {
      findMany: jest.fn().mockResolvedValue(opts.durableViews ?? []),
    },
    orderItem: {
      findMany: jest.fn().mockResolvedValue(opts.purchases ?? []),
    },
    wishlistItem: { findMany: jest.fn().mockResolvedValue([]) },
    cartItem: { findMany: jest.fn().mockResolvedValue([]) },
    searchQuery: { findMany: jest.fn().mockResolvedValue([]) },
    vendorFollow: { findMany: jest.fn().mockResolvedValue([]) },
    recommendationEvent: {
      findMany: jest.fn((args: { where: Record<string, unknown> }) =>
        Promise.resolve(eventsFor(args.where)),
      ),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
    },
    product: {
      findUnique: jest.fn(),
      findMany: jest.fn(
        (args: { where: { id?: { in?: string[]; notIn?: string[] } } }) => {
          const { in: inIds, notIn } = args.where.id ?? {};
          if (inIds && !notIn)
            return Promise.resolve(catalog.filter((p) => inIds.includes(p.id)));
          return Promise.resolve(
            catalog.filter((p) => !(notIn ?? []).includes(p.id)),
          );
        },
      ),
    },
  };
  const products = {
    findPublicCardsByIds: jest.fn((ids: string[]) =>
      Promise.resolve(ids.map((id) => ({ id, name: id }))),
    ),
  };
  const popularIds = opts.popular ?? [];
  const popular = {
    discover: jest
      .fn()
      .mockResolvedValue(
        popularIds.slice(0, RECOMMENDATION_LIMIT).map((id) => ({ id })),
      ),
    discoverPool: jest.fn().mockResolvedValue(popularIds.map((id) => ({ id }))),
  };
  const transactions = { run: jest.fn() };
  const cache = {
    wrap: jest.fn((_k: string, _t: number, fn: () => unknown) => fn()),
    invalidateRecommendations: jest.fn().mockResolvedValue(undefined),
  };
  const affinity = {
    forSeeds: jest.fn().mockResolvedValue(opts.coPurchased ?? []),
    relatedTo: jest.fn().mockResolvedValue([]),
  };
  const service = new PersonalizedFeedService(
    prisma as never,
    transactions as never,
    products as never,
    popular as never,
    affinity as never,
    cache as never,
  );
  return { service, prisma, products, popular, cache, affinity };
}

describe('PersonalizedFeedService', () => {
  describe('dismissProduct ("Not interested")', () => {
    it('needs to know who is dismissing', async () => {
      const { service, prisma } = build();

      await expect(
        service.dismissProduct({ productId: 'p1' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.product.findUnique).not.toHaveBeenCalled();
    });

    it('rejects a product that does not exist', async () => {
      const { service, prisma } = build();
      prisma.product.findUnique.mockResolvedValue(null);

      await expect(
        service.dismissProduct({ productId: 'nope', userId: 'u1' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('records the dismissal for a signed-in user with the product’s store and category', async () => {
      const { service, prisma } = build();
      prisma.product.findUnique.mockResolvedValue({
        id: 'p1',
        vendorId: 'v1',
        categoryId: 'c1',
      });

      await expect(
        service.dismissProduct({ productId: 'p1', userId: 'u1' }),
      ).resolves.toEqual({ dismissed: true });

      expect(prisma.recommendationEvent.create).toHaveBeenCalledWith({
        data: {
          eventType: NOT_INTERESTED_EVENT,
          surface: 'HOME_FOR_YOU',
          productId: 'p1',
          vendorId: 'v1',
          categoryId: 'c1',
          userId: 'u1',
          sessionId: null,
        },
      });
    });

    it('records it for a guest by session, falling back to the visitor id', async () => {
      const { service, prisma } = build();
      prisma.product.findUnique.mockResolvedValue({
        id: 'p1',
        vendorId: 'v1',
        categoryId: 'c1',
      });

      await service.dismissProduct({
        productId: 'p1',
        sessionId: 's1',
        visitorId: 'vis',
      });
      await service.dismissProduct({ productId: 'p1', visitorId: 'vis' });

      const sessions = prisma.recommendationEvent.create.mock.calls.map(
        (c) => c[0].data.sessionId,
      );
      expect(sessions).toEqual(['s1', 'vis']);
      expect(
        prisma.recommendationEvent.create.mock.calls[0][0].data.userId,
      ).toBeNull();
    });

    it('is safe to repeat: a product already dismissed is not recorded twice', async () => {
      const { service, prisma, cache } = build();
      prisma.product.findUnique.mockResolvedValue({
        id: 'p1',
        vendorId: 'v1',
        categoryId: 'c1',
      });
      prisma.recommendationEvent.findFirst.mockResolvedValue({ id: 'e1' });

      await expect(
        service.dismissProduct({ productId: 'p1', userId: 'u1' }),
      ).resolves.toEqual({ dismissed: true });

      expect(prisma.recommendationEvent.create).not.toHaveBeenCalled();
      expect(cache.invalidateRecommendations).toHaveBeenCalled();
    });

    it('drops the cached shelf so the next read reflects the dismissal', async () => {
      const { service, prisma, cache } = build();
      prisma.product.findUnique.mockResolvedValue({
        id: 'p1',
        vendorId: 'v1',
        categoryId: 'c1',
      });

      await service.dismissProduct({
        productId: 'p1',
        userId: 'u1',
        sessionId: 's1',
        visitorId: 'vis',
      });

      expect(cache.invalidateRecommendations).toHaveBeenCalledWith(
        'u1',
        's1',
        'vis',
      );
    });
  });

  describe('recentlyViewed', () => {
    it('shows nothing, and asks the database nothing, when it does not know who is asking', async () => {
      const { service, prisma } = build();

      await expect(service.recentlyViewed()).resolves.toEqual([]);
      expect(prisma.recentProductView.findMany).not.toHaveBeenCalled();
    });

    it('merges the durable and older view records, newest first, one entry per product', async () => {
      const { service, products } = build({
        durableViews: [
          { productId: 'a', lastViewedAt: daysAgo(3) },
          { productId: 'b', lastViewedAt: daysAgo(1) },
        ],
        legacyViews: [
          { productId: 'a', createdAt: daysAgo(0.5) },
          { productId: 'c', createdAt: daysAgo(2) },
        ],
      });

      await service.recentlyViewed('u1', 's1');

      expect(products.findPublicCardsByIds).toHaveBeenCalledWith(
        ['a', 'b', 'c'],
        true,
      );
    });

    it('shows at most twelve products', async () => {
      const { service, products } = build({
        durableViews: Array.from({ length: 20 }, (_, i) => ({
          productId: `p${i}`,
          lastViewedAt: daysAgo(i),
        })),
      });

      await service.recentlyViewed('u1');

      expect(products.findPublicCardsByIds.mock.calls[0][0]).toHaveLength(12);
      expect(products.findPublicCardsByIds.mock.calls[0][0][0]).toBe('p0');
    });

    it('for a signed-in shopper also includes what this browser viewed as a guest', async () => {
      const { service, prisma } = build();

      await service.recentlyViewed('u1', 's1', 'vis');

      expect(prisma.recentProductView.findMany.mock.calls[0][0].where).toEqual({
        OR: [{ userId: 'u1' }, { visitorId: { in: ['vis', 's1'] } }],
      });
    });

    it('for a guest only looks inside the history retention window', async () => {
      const { service, prisma } = build();

      await service.recentlyViewed(undefined, 's1', 'vis');

      const where = prisma.recentProductView.findMany.mock.calls[0][0].where;
      expect(where.visitorId).toEqual({ in: ['vis', 's1'] });
      expect(where.lastViewedAt.gte).toBeInstanceOf(Date);
    });

    it('does not read older view records for a guest with no session', async () => {
      const { service, prisma } = build();

      await service.recentlyViewed(undefined, undefined, 'vis');

      expect(prisma.productView.findMany).not.toHaveBeenCalled();
    });
  });

  describe('forYou', () => {
    it('with nothing known about the shopper, shows the popular shelf', async () => {
      const { service, popular, prisma } = build({ popular: ['x', 'y'] });

      const result = await service.forYou(undefined, 's1');

      expect(popular.discover).toHaveBeenCalled();
      expect(result.map((p) => p.id)).toEqual(['x', 'y']);
      expect(prisma.product.findMany).not.toHaveBeenCalled();
    });

    it('puts products from categories the shopper viewed first, each with a reason', async () => {
      const catalog = [
        product('seen', 'c-shoes'),
        product('shoe-2', 'c-shoes'),
        product('shoe-3', 'c-shoes'),
        product('other', 'c-other'),
      ];
      const { service } = build({
        catalog,
        durableViews: [{ productId: 'seen', lastViewedAt: daysAgo(1) }],
        popular: ['pop-1', 'pop-2'],
      });

      const result = await service.forYou('u1');

      const ids = result.map((p) => p.id);
      expect(ids).not.toContain('seen');
      expect(ids.indexOf('shoe-2')).toBeLessThan(ids.indexOf('pop-1'));
      const shoe = result.find((p) => p.id === 'shoe-2') as {
        recommendationReason?: unknown;
      };
      expect(shoe.recommendationReason).toBeTruthy();
    });

    it('never shows a product the shopper said they are not interested in', async () => {
      const catalog = [
        product('seen', 'c1'),
        product('bad', 'c1'),
        product('good', 'c1'),
      ];
      const { service, prisma } = build({
        catalog,
        durableViews: [{ productId: 'seen', lastViewedAt: daysAgo(1) }],
        dismissed: ['bad'],
        popular: ['bad', 'pop-1'],
      });

      const result = await service.forYou('u1');

      const ids = result.map((p) => p.id);
      expect(ids).toContain('good');
      expect(ids).not.toContain('bad');
      // The main candidate query leaves it out too; the "small catalogue" re-query relies on scoring.
      const firstExclusion = prisma.product.findMany.mock.calls
        .map((c) => c[0].where.id?.notIn)
        .find(Boolean);
      expect(firstExclusion).toContain('bad');
    });

    it('tops the shelf up with popular products, unseen ones first and a viewed one only as a last resort', async () => {
      const { service } = build({
        catalog: [product('seen', 'c1'), product('only-match', 'c1')],
        durableViews: [{ productId: 'seen', lastViewedAt: daysAgo(1) }],
        popular: ['seen', 'pop-1', 'pop-2'],
      });

      const ids = (await service.forYou('u1')).map((p) => p.id);

      expect(ids[0]).toBe('only-match');
      expect(ids.indexOf('pop-1')).toBeLessThan(ids.indexOf('seen'));
      expect(ids.indexOf('pop-2')).toBeLessThan(ids.indexOf('seen'));
      expect(ids[ids.length - 1]).toBe('seen');
    });

    it('uses what a signed-in shopper bought to find what other buyers also bought', async () => {
      const { service, affinity } = build({
        catalog: [product('bought', 'c1'), product('also', 'c2')],
        purchases: [{ productId: 'bought', quantity: 2 }],
        coPurchased: [{ productId: 'also', score: 0.5, pairCount: 4 }],
      });

      const result = await service.forYou('u1');

      // It asks the precomputed table about what was bought, and leaves out what must not come back.
      expect(affinity.forSeeds).toHaveBeenCalledWith(
        ['bought'],
        expect.arrayContaining(['bought']),
      );
      expect(result.map((p) => p.id)).toContain('also');
    });

    it('does not look at orders, carts, wishlists or follows for a guest', async () => {
      const { service, prisma } = build({
        catalog: [product('seen', 'c1'), product('x', 'c1')],
        durableViews: [{ productId: 'seen', lastViewedAt: daysAgo(1) }],
        popular: ['pop-1'],
      });

      await service.forYou(undefined, 's1', 'vis');

      expect(prisma.orderItem.findMany).not.toHaveBeenCalled();
      expect(prisma.wishlistItem.findMany).not.toHaveBeenCalled();
      expect(prisma.cartItem.findMany).not.toHaveBeenCalled();
      expect(prisma.vendorFollow.findMany).not.toHaveBeenCalled();
    });

    it('caches the shelf per shopper for 90 seconds, keyed by user, then visitor, then session', async () => {
      const { service, cache } = build({ popular: ['x'] });

      await service.forYou('u1', 's1', 'vis');
      await service.forYou(undefined, 's1', 'vis');
      await service.forYou(undefined, 's1');
      await service.forYou();

      expect(cache.wrap.mock.calls.map((c) => [c[0], c[1]])).toEqual([
        ['recommendations:for-you:u1', 90],
        ['recommendations:for-you:vis', 90],
        ['recommendations:for-you:s1', 90],
        ['recommendations:for-you:anonymous', 90],
      ]);
    });
  });
});
