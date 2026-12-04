import { PopularProductsService } from '../services/popular-products.service';
import { RECOMMENDATION_LIMIT } from '../utils/recommendation.util';

describe('PopularProductsService', () => {
  const pool = Array.from({ length: 50 }, (_, i) => ({ id: `p${i}` }));
  let products: { findTrending: jest.Mock };
  let cache: { wrap: jest.Mock };

  beforeEach(() => {
    products = { findTrending: jest.fn().mockResolvedValue(pool) };
    cache = { wrap: jest.fn((_k, _t, fn: () => unknown) => fn()) };
  });

  it('asks for a wide pool of the last 30 days, so callers can drop what a shopper has seen', async () => {
    const service = new PopularProductsService(
      products as never,
      cache as never,
    );

    await expect(service.discoverPool()).resolves.toHaveLength(50);
    expect(products.findTrending).toHaveBeenCalledWith({ limit: 50, days: 30 });
  });

  it('caches the pool for five minutes', async () => {
    const service = new PopularProductsService(
      products as never,
      cache as never,
    );

    await service.discoverPool();

    expect(cache.wrap).toHaveBeenCalledWith(
      'recommendations:discover-pool',
      300,
      expect.any(Function),
    );
  });

  it('shows only the first shelf-sized slice of the pool', async () => {
    const service = new PopularProductsService(
      products as never,
      cache as never,
    );

    const shelf = await service.discover();

    expect(shelf).toHaveLength(RECOMMENDATION_LIMIT);
    expect(shelf[0]).toEqual({ id: 'p0' });
  });

  it('works without a cache', async () => {
    const service = new PopularProductsService(products as never);

    await expect(service.discover()).resolves.toHaveLength(
      RECOMMENDATION_LIMIT,
    );
  });
});
