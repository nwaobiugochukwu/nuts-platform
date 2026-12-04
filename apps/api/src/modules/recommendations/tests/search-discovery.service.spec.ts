import { SearchDiscoveryService } from '../services/search-discovery.service';
import {
  SEARCH_DISCOVERY_PRODUCT_LIMIT,
  SEARCH_DISCOVERY_VENDOR_LIMIT,
} from '../utils/recommendation.util';

const candidate = (
  id: string,
  categoryId: string,
  vendorId: string,
  name = `Item ${id}`,
) => ({
  id,
  name,
  categoryId,
  vendorId,
});
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const store = (id: string, previews: string[]) => ({
  id,
  storeName: `Store ${id}`,
  storeSlug: `store-${id}`,
  storeDescription: null,
  storeLogoUrl: null,
  isVerified: true,
  featuredProducts: previews.map((p) => ({ id: p })),
});

describe('SearchDiscoveryService', () => {
  let prisma: {
    recentProductView: { findMany: jest.Mock };
    searchQuery: { findMany: jest.Mock };
    product: { findMany: jest.Mock };
  };
  let products: { findPublicCardsByIds: jest.Mock };
  let stores: { discoverStores: jest.Mock };
  let cache: { wrap: jest.Mock };
  let service: SearchDiscoveryService;

  beforeEach(() => {
    prisma = {
      recentProductView: { findMany: jest.fn().mockResolvedValue([]) },
      searchQuery: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: jest.fn().mockResolvedValue([]) },
    };
    products = {
      findPublicCardsByIds: jest.fn((ids: string[]) =>
        Promise.resolve(ids.map((id) => ({ id, name: `Card ${id}` }))),
      ),
    };
    stores = { discoverStores: jest.fn().mockResolvedValue([]) };
    cache = { wrap: jest.fn((_k, _t, fn: () => unknown) => fn()) };
    service = new SearchDiscoveryService(
      prisma as never,
      products as never,
      stores as never,
      cache as never,
    );
  });

  it('returns nothing when it does not know who is asking', async () => {
    await expect(service.searchDiscover()).resolves.toEqual({ items: [] });
    expect(prisma.product.findMany).not.toHaveBeenCalled();
  });

  it('a new visitor still gets a spread of products labelled as picks from across NUTS', async () => {
    prisma.product.findMany
      .mockResolvedValueOnce([
        candidate('a', 'c1', 'v1'),
        candidate('b', 'c2', 'v2'),
      ])
      .mockResolvedValueOnce([]);

    const { items } = await service.searchDiscover(undefined, 's1');

    expect(items.map((i) => (i as any).reason)).toEqual([
      'A pick from across NUTS',
      'A pick from across NUTS',
    ]);
  });

  it('prefers products from categories and stores the shopper looked at, and says why', async () => {
    prisma.recentProductView.findMany.mockResolvedValue([
      {
        productId: 'seen',
        product: { categoryId: 'c-seen', vendorId: 'v-seen' },
      },
    ]);
    prisma.product.findMany
      .mockResolvedValueOnce([
        candidate('same-cat', 'c-seen', 'v-other'),
        candidate('same-store', 'c-other', 'v-seen'),
      ])
      .mockResolvedValueOnce([candidate('random', 'c-x', 'v-x')])
      .mockResolvedValueOnce([]);

    const { items } = await service.searchDiscover('u1');

    const byId = Object.fromEntries(
      items.map((i) => [(i as any).product.id, (i as any).reason]),
    );
    expect(byId['same-cat']).toBe('Related to products you viewed');
    expect(byId['same-store']).toBe('More from a store you explored');
    expect(byId['random']).toBe('A pick from across NUTS');
    expect((items[0] as any).product.id).toBe('same-cat');
  });

  it('boosts products whose name matches what the shopper just searched for', async () => {
    prisma.searchQuery.findMany.mockResolvedValue([
      { query: 'leather sandals' },
    ]);
    prisma.product.findMany
      .mockResolvedValueOnce([
        candidate('sandal', 'c1', 'v1', 'Leather Sandals'),
      ])
      .mockResolvedValueOnce([candidate('shirt', 'c2', 'v2', 'Linen Shirt')])
      .mockResolvedValueOnce([]);

    const { items } = await service.searchDiscover('u1');

    expect((items[0] as any).product.id).toBe('sandal');
  });

  it('keeps every shelf varied: no more than two from one store while others are available', async () => {
    const same = Array.from({ length: 6 }, (_, i) =>
      candidate(uuid(i), `c${i}`, 'one-store'),
    );
    const others = Array.from({ length: 6 }, (_, i) =>
      candidate(uuid(100 + i), `d${i}`, `store-${i}`),
    );
    prisma.product.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([...same, ...others])
      .mockResolvedValueOnce([]);

    const { items } = await service.searchDiscover('u1');
    const picked = products.findPublicCardsByIds.mock.calls[0][0] as string[];
    const fromOneStore = picked.filter((id) => same.some((c) => c.id === id));

    expect(picked.length).toBeLessThanOrEqual(SEARCH_DISCOVERY_PRODUCT_LIMIT);
    expect(fromOneStore.length).toBeLessThanOrEqual(2);
    expect(items.length).toBeGreaterThan(0);
  });

  it('shows store cards with their preview products and does not repeat those products on their own', async () => {
    prisma.product.findMany.mockResolvedValue([
      candidate('p1', 'c1', 'v1'),
      candidate('preview-1', 'c2', 'v2'),
    ]);
    stores.discoverStores.mockResolvedValue([store('s-a', ['preview-1'])]);

    const { items } = await service.searchDiscover('u1');

    const vendorItems = items.filter((i) => i.type === 'vendor');
    const productIds = items
      .filter((i) => i.type === 'product')
      .map((i) => (i as any).product.id);
    expect(vendorItems).toHaveLength(1);
    expect((vendorItems[0] as any).products.map((p: any) => p.id)).toEqual([
      'preview-1',
    ]);
    expect(productIds).not.toContain('preview-1');
  });

  it('drops a store whose preview products can no longer be shown', async () => {
    prisma.product.findMany.mockResolvedValue([candidate('p1', 'c1', 'v1')]);
    stores.discoverStores.mockResolvedValue([store('s-a', ['gone'])]);
    products.findPublicCardsByIds.mockImplementation((ids: string[]) =>
      Promise.resolve(ids.filter((id) => id !== 'gone').map((id) => ({ id }))),
    );

    const { items } = await service.searchDiscover('u1');

    expect(items.some((i) => i.type === 'vendor')).toBe(false);
  });

  it('never returns more than the product and store limits together', async () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      candidate(uuid(i), `c${i}`, `v${i}`),
    );
    prisma.product.findMany.mockResolvedValue(many);
    stores.discoverStores.mockResolvedValue(
      Array.from({ length: 10 }, (_, i) => store(`s${i}`, [uuid(500 + i)])),
    );

    const { items } = await service.searchDiscover('u1');

    expect(items.length).toBeLessThanOrEqual(
      SEARCH_DISCOVERY_PRODUCT_LIMIT + SEARCH_DISCOVERY_VENDOR_LIMIT,
    );
  });

  it('lets already-viewed products back in when the shopper has seen everything', async () => {
    prisma.recentProductView.findMany.mockResolvedValue([
      { productId: 'only', product: { categoryId: 'c1', vendorId: 'v1' } },
    ]);
    prisma.product.findMany.mockImplementation((args: { where: unknown }) => {
      const excludesViewed = JSON.stringify(args.where).includes('"notIn"');
      return Promise.resolve(
        excludesViewed ? [] : [candidate('only', 'c1', 'v1')],
      );
    });

    const { items } = await service.searchDiscover('u1');

    expect(items.map((i) => (i as any).product.id)).toEqual(['only']);
  });

  it('caches the answer per shopper for a minute, keyed by user, then visitor, then session', async () => {
    await service.searchDiscover('u1', 's1', 'v1');
    await service.searchDiscover(undefined, 's1', 'v1');
    await service.searchDiscover(undefined, 's1');

    expect(cache.wrap.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ['recommendations:search-discover:u1', 60],
      ['recommendations:search-discover:v1', 60],
      ['recommendations:search-discover:s1', 60],
    ]);
  });
});
