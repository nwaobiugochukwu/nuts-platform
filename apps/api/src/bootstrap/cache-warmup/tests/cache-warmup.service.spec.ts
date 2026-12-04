import { CategoriesService } from '@api/modules/categories/services/categories.service';
import { PublicPromotionsService } from '@api/modules/discounts/services/public-promotions.service';
import { ProductCatalogService } from '@api/modules/products/services/product-catalog.service';
import { VendorsService } from '@api/modules/vendors/services/vendors.service';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { CacheWarmupService } from '../cache-warmup.service';

function build(
  overrides: {
    discoveryFails?: boolean;
    tree?: Array<{ id: string; children?: unknown[] }>;
    env?: Record<string, string>;
  } = {},
) {
  const calls: string[] = [];
  const discover = jest.fn((params?: { categoryId?: string }) => {
    if (overrides.discoveryFails) return Promise.reject(new Error('db down'));
    calls.push(params?.categoryId ? `shelf:${params.categoryId}` : 'discover');
    return Promise.resolve();
  });
  const stubs = new Map<unknown, unknown>([
    [
      CategoriesService,
      {
        getTree: jest.fn(() => {
          calls.push('categories');
          return Promise.resolve(overrides.tree);
        }),
      },
    ],
    [
      PublicPromotionsService,
      {
        getPublicPlatformPromos: jest.fn(() => {
          calls.push('campaigns');
          return Promise.resolve();
        }),
      },
    ],
    [
      VendorsService,
      {
        findFeaturedPublicVendors: jest.fn(() => {
          calls.push('vendors');
          return Promise.resolve();
        }),
      },
    ],
    [
      ProductCatalogService,
      {
        findAllPublicCursor: discover,
      },
    ],
  ]);
  const moduleRef = {
    get: (token: unknown) => stubs.get(token),
  } as unknown as ModuleRef;
  const config = {
    get: (key: string, fallback?: string) =>
      overrides.env?.[key] ?? (key === 'NODE_ENV' ? 'test' : fallback),
  } as unknown as ConfigService;
  return {
    service: new CacheWarmupService(moduleRef, config),
    calls,
    discover,
  };
}

describe('CacheWarmupService', () => {
  it('runs the same service calls the public routes use', async () => {
    const { service, calls } = build();
    await service.warm();
    expect(calls).toEqual(['categories', 'campaigns', 'vendors', 'discover']);
  });

  it('a failing step is skipped and the rest still run', async () => {
    const { service, calls } = build({ discoveryFails: true });
    await expect(service.warm()).resolves.toBeUndefined();
    expect(calls).toEqual(['categories', 'campaigns', 'vendors']);
  });

  it('does nothing when NODE_ENV is test', () => {
    jest.useFakeTimers();
    const { service, calls } = build();
    service.onApplicationBootstrap();
    jest.advanceTimersByTime(10_000);
    expect(calls).toEqual([]);
    jest.useRealTimers();
  });

  it('warms the first page of every sub-category through the discover feed, for categories that have any', async () => {
    const { service, discover } = build({
      tree: [
        { id: 'fashion', children: [{ id: 'women' }, { id: 'men' }] },
        { id: 'leaf-only', children: [] },
        { id: 'food', children: [{ id: 'snacks' }] },
      ],
    });
    await service.warm();
    const shelves = discover.mock.calls
      .map(([params]) => params)
      .filter((params) => params?.categoryId);
    expect(shelves).toEqual([
      { categoryId: 'women', limit: 12, sort: 'newest' },
      { categoryId: 'men', limit: 12, sort: 'newest' },
      { categoryId: 'snacks', limit: 12, sort: 'newest' },
    ]);
  });

  it('does not start a second pass while one is still running', async () => {
    const { service, calls } = build();
    await Promise.all([service.warm(), service.warm()]);
    expect(calls.filter((c) => c === 'categories')).toHaveLength(1);
  });

  describe('repeating', () => {
    afterEach(() => jest.useRealTimers());

    it('repeats on the configured interval outside test mode', async () => {
      jest.useFakeTimers();
      const { service, calls } = build({
        env: { NODE_ENV: 'development', CACHE_WARMUP_INTERVAL_SECONDS: '60' },
      });
      service.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(3_000 + 60_000 * 2);
      expect(
        calls.filter((c) => c === 'categories').length,
      ).toBeGreaterThanOrEqual(3);
      service.onApplicationShutdown();
    });

    it('warms once only when the interval is 0', async () => {
      jest.useFakeTimers();
      const { service, calls } = build({
        env: { NODE_ENV: 'development', CACHE_WARMUP_INTERVAL_SECONDS: '0' },
      });
      service.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(3_000 + 10 * 60_000);
      expect(calls.filter((c) => c === 'categories')).toHaveLength(1);
      service.onApplicationShutdown();
    });

    it('stops repeating on shutdown', async () => {
      jest.useFakeTimers();
      const { service, calls } = build({
        env: { NODE_ENV: 'development', CACHE_WARMUP_INTERVAL_SECONDS: '60' },
      });
      service.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(3_000);
      service.onApplicationShutdown();
      await jest.advanceTimersByTimeAsync(10 * 60_000);
      expect(calls.filter((c) => c === 'categories')).toHaveLength(1);
    });
  });
});
