import { StoreDiscoveryService } from '../services/store-discovery.service';
import { STARTER_SAMPLER_VENDOR_LIMIT } from '../utils/recommendation.util';

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sampled = (
  id: string,
  categoryId: string,
  vendorId: string,
  ageDays = 1,
) => ({
  id,
  categoryId,
  vendorId,
  createdAt: new Date(Date.now() - ageDays * 86_400_000),
});
const vendorRow = (id: string) => ({
  id,
  storeName: `Store ${id}`,
  storeSlug: `store-${id}`,
  storeDescription: null,
  storeLogoUrl: null,
  isVerified: false,
});

describe('StoreDiscoveryService', () => {
  let prisma: {
    product: { findMany: jest.Mock };
    vendor: { findMany: jest.Mock };
    recentProductView: { findMany: jest.Mock };
  };
  let products: { findPublicCardsByIds: jest.Mock };
  let cache: { wrap: jest.Mock };
  let service: StoreDiscoveryService;

  beforeEach(() => {
    prisma = {
      product: { findMany: jest.fn().mockResolvedValue([]) },
      vendor: { findMany: jest.fn().mockResolvedValue([]) },
      recentProductView: { findMany: jest.fn().mockResolvedValue([]) },
    };
    products = {
      findPublicCardsByIds: jest.fn((ids: string[]) =>
        Promise.resolve(ids.map((id) => ({ id }))),
      ),
    };
    cache = { wrap: jest.fn((_k, _t, fn: () => unknown) => fn()) };
    service = new StoreDiscoveryService(
      prisma as never,
      products as never,
      cache as never,
    );
  });

  describe('starterSampler', () => {
    it('returns nothing when it does not know who is asking', async () => {
      await expect(service.starterSampler()).resolves.toEqual({ vendors: [] });
      expect(prisma.product.findMany).not.toHaveBeenCalled();
    });

    it('returns nothing when the marketplace has no eligible store', async () => {
      await expect(service.starterSampler('u1')).resolves.toEqual({
        vendors: [],
      });
    });

    it('picks one product per store, each from a different category, and attaches the store details', async () => {
      prisma.product.findMany
        .mockResolvedValueOnce([
          sampled('a', 'c1', 'v1'),
          sampled('b', 'c1', 'v2'),
          sampled('c', 'c2', 'v3'),
        ])
        .mockResolvedValueOnce([]) // wrap-around slice
        .mockImplementation((args: { where: { vendorId?: string } }) =>
          Promise.resolve(
            args.where.vendorId
              ? [{ id: `${args.where.vendorId}-product` }]
              : [],
          ),
        );
      prisma.vendor.findMany
        .mockResolvedValueOnce([]) // top-up of stores (none needed beyond what was sampled)
        .mockResolvedValue([vendorRow('v1'), vendorRow('v2'), vendorRow('v3')]);

      const { vendors } = await service.starterSampler('u1');

      expect(vendors.length).toBeGreaterThan(0);
      for (const entry of vendors) {
        expect(entry.products).toHaveLength(1);
        expect(entry.vendor.storeName).toMatch(/^Store v/);
      }
      expect(new Set(vendors.map((v) => v.vendor.id)).size).toBe(
        vendors.length,
      );
    });

    it('never offers more stores than the limit', async () => {
      const candidates = Array.from({ length: 40 }, (_, i) =>
        sampled(uuid(i), `c${i}`, `v${i}`),
      );
      prisma.product.findMany
        .mockResolvedValueOnce(candidates)
        .mockImplementation((args: { where: { vendorId?: string } }) =>
          Promise.resolve(
            args.where.vendorId
              ? [{ id: `${args.where.vendorId}-product` }]
              : [],
          ),
        );
      prisma.vendor.findMany.mockImplementation(
        (args: { where: { id?: { in?: string[] } } }) =>
          Promise.resolve((args.where.id?.in ?? []).map(vendorRow)),
      );

      const { vendors } = await service.starterSampler('u1');

      expect(vendors.length).toBeLessThanOrEqual(STARTER_SAMPLER_VENDOR_LIMIT);
    });

    it('tops up with verified, newest stores when too few stores were sampled', async () => {
      prisma.product.findMany
        .mockResolvedValueOnce([sampled('a', 'c1', 'v1')])
        .mockImplementation((args: { where: { vendorId?: string } }) =>
          Promise.resolve(
            args.where.vendorId
              ? [{ id: `${args.where.vendorId}-product` }]
              : [],
          ),
        );
      // The service adds to the same array after the query runs, so take a copy of the arguments now.
      const topUpArgs: unknown[] = [];
      prisma.vendor.findMany
        .mockImplementationOnce((args: unknown) => {
          topUpArgs.push(JSON.parse(JSON.stringify(args)));
          return Promise.resolve([{ id: 'v-extra' }]);
        })
        .mockResolvedValue([vendorRow('v1'), vendorRow('v-extra')]);

      await service.starterSampler('u1');

      const topUp = topUpArgs[0] as {
        where: { id: unknown };
        orderBy: unknown;
      };
      expect(topUp.where.id).toEqual({ notIn: ['v1'] });
      expect(topUp.orderBy).toEqual([
        { isVerified: 'desc' },
        { createdAt: 'desc' },
      ]);
    });

    it('is stable for the same shopper on the same day', async () => {
      const pool = Array.from({ length: 30 }, (_, i) =>
        sampled(uuid(i), `c${i}`, `v${i}`, i),
      );
      const setup = () => {
        prisma.product.findMany.mockReset();
        prisma.product.findMany
          .mockResolvedValueOnce(pool)
          .mockImplementation((args: { where: { vendorId?: string } }) =>
            Promise.resolve(
              args.where.vendorId
                ? [
                    { id: `${args.where.vendorId}-p1` },
                    { id: `${args.where.vendorId}-p2` },
                  ]
                : [],
            ),
          );
        prisma.vendor.findMany.mockImplementation(
          (args: { where: { id?: { in?: string[] } } }) =>
            Promise.resolve((args.where.id?.in ?? []).map(vendorRow)),
        );
      };
      setup();
      const first = await service.starterSampler('u1');
      setup();
      const second = await service.starterSampler('u1');

      expect(second.vendors.map((v) => v.vendor.id)).toEqual(
        first.vendors.map((v) => v.vendor.id),
      );
    });

    it('caches per shopper and day for ten minutes', async () => {
      await service.starterSampler('u1');

      const [key, ttl] = cache.wrap.mock.calls[0];
      expect(key).toMatch(
        /^recommendations:starter-sampler:u1:\d{4}-\d{2}-\d{2}$/,
      );
      expect(ttl).toBe(600);
    });
  });

  describe('discoverStores', () => {
    const candidate = (
      id: string,
      opts: { verified?: boolean; categoryId?: string; createdAt?: Date } = {},
    ) => ({
      ...vendorRow(id),
      isVerified: opts.verified ?? false,
      createdAt: opts.createdAt ?? new Date('2026-01-01'),
      products: [
        {
          id: `${id}-p`,
          name: `Product of ${id}`,
          slug: `${id}-p`,
          price: 1500,
          stock: 5,
          hasVariants: false,
          categoryId: opts.categoryId ?? 'c-none',
          createdAt: new Date('2026-11-01'),
          variants: [] as Array<{ stock: number }>,
          images: [{ url: `https://img/${id}.jpg` }],
        },
      ],
    });

    it('does not read browsing history for an anonymous caller', async () => {
      prisma.vendor.findMany.mockResolvedValue([candidate('a')]);

      await service.discoverStores();

      expect(prisma.recentProductView.findMany).not.toHaveBeenCalled();
    });

    it('ranks stores selling in categories the shopper has been browsing higher', async () => {
      prisma.recentProductView.findMany.mockResolvedValue([
        { product: { categoryId: 'c-shoes' } },
      ]);
      prisma.vendor.findMany.mockResolvedValue([
        candidate('plain', { verified: true }),
        candidate('shoes', { categoryId: 'c-shoes' }),
      ]);

      const result = await service.discoverStores('u1');

      expect(result.map((s) => s.id)).toEqual(['shoes', 'plain']);
    });

    it('puts verified stores first when nothing else separates them', async () => {
      prisma.vendor.findMany.mockResolvedValue([
        candidate('plain'),
        candidate('verified', { verified: true }),
      ]);

      const result = await service.discoverStores(undefined, 's1');

      expect(result[0].id).toBe('verified');
    });

    it('returns at most ten stores', async () => {
      prisma.vendor.findMany.mockResolvedValue(
        Array.from({ length: 25 }, (_, i) => candidate(`s${i}`)),
      );

      await expect(service.discoverStores('u1')).resolves.toHaveLength(10);
    });

    it('describes each featured product with its price, thumbnail and stock status', async () => {
      prisma.vendor.findMany.mockResolvedValue([candidate('a')]);

      const [store] = await service.discoverStores('u1');

      expect(store.featuredProducts[0]).toMatchObject({
        id: 'a-p',
        price: 1500,
        thumbnail: 'https://img/a.jpg',
        hasVariants: false,
        vendor: { id: 'a', storeName: 'Store a' },
      });
      expect(store.featuredProducts[0].stockStatus).toBeDefined();
    });

    it('adds up the variant stock for a product that has variants', async () => {
      const withVariants = candidate('a');
      withVariants.products[0] = {
        ...withVariants.products[0],
        hasVariants: true,
        stock: 0,
        variants: [{ stock: 0 }, { stock: 0 }],
      };
      const inStock = candidate('b');
      inStock.products[0] = {
        ...inStock.products[0],
        hasVariants: true,
        stock: 0,
        variants: [{ stock: 4 }, { stock: 3 }],
      };
      prisma.vendor.findMany.mockResolvedValue([withVariants, inStock]);

      const result = await service.discoverStores('u1');
      const status = (id: string) =>
        result.find((s) => s.id === id)!.featuredProducts[0].stockStatus;

      expect(status('a')).not.toBe(status('b'));
    });

    it('caches per shopper for three minutes, using "anonymous" when nobody is identified', async () => {
      await service.discoverStores();
      await service.discoverStores('u1');

      expect(cache.wrap.mock.calls.map((c) => [c[0], c[1]])).toEqual([
        ['recommendations:stores:anonymous', 180],
        ['recommendations:stores:u1', 180],
      ]);
    });
  });
});
