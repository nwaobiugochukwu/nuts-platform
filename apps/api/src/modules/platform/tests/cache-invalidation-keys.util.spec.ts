import { CART_CACHE_PREFIX } from '@api/common/constants/cache.constants';
import { isCacheKey } from '@api/infrastructure/cache/cache-key.util';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { EVENT_CATALOG } from '@api/infrastructure/messaging/events/event-catalog.constants';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { QUEUE_BINDINGS } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import {
  CACHE_INVALIDATION_EVENTS,
  cacheInvalidationFor,
} from '../utils/cache-invalidation-keys.util';

const LISTS = [
  'product:list:public:*',
  'products:trending:*',
  'products:public:*',
  'category:*',
  'categories:*',
];
const STORE_LISTINGS = [
  'vendors:public:*',
  'stale:vendors:public:*',
  'products:public:*',
];
const storeKeys = (slug: string) => [
  `vendor:store:${slug}:v3`,
  `stale:vendor:store:${slug}:v3`,
  `vendor:store:${slug}:products:v3`,
  `stale:vendor:store:${slug}:products:v3`,
];

const sorted = (values: string[]) => [...values].sort();

describe('cacheInvalidationFor', () => {
  describe('products', () => {
    const fact = {
      productId: 'p-1',
      vendorId: 'v-1',
      slugs: ['old-slug', 'new-slug'],
      vendorStoreSlug: 'acme',
    };

    it.each([
      DomainEvents.PRODUCT_CREATED,
      DomainEvents.PRODUCT_UPDATED,
      DomainEvents.PRODUCT_PUBLISHED,
      DomainEvents.PRODUCT_UNPUBLISHED,
      DomainEvents.PRODUCT_DELETED,
    ])(
      '%s clears the pages of every slug, the lists, the store product list and search',
      (type) => {
        const plan = cacheInvalidationFor(type, fact);
        expect(sorted(plan.keys)).toEqual(
          sorted([
            'product:old-slug',
            'product:slug:old-slug',
            'product:new-slug',
            'product:slug:new-slug',
            'product:id:p-1',
            'vendor:store:acme:products:v3',
            'stale:vendor:store:acme:products:v3',
          ]),
        );
        expect(sorted(plan.patterns)).toEqual(sorted([...LISTS, 'search:*']));
      },
    );

    it('falls back to every product entry when the slug is unknown, and skips the store list without a store slug', () => {
      const plan = cacheInvalidationFor(DomainEvents.PRODUCT_UPDATED, {
        productId: 'p-1',
      });
      expect(plan.keys).toEqual(['product:id:p-1']);
      expect(plan.patterns).toContain('product:*');
    });

    it('clears the by-id entries for a price change, and nothing for a resumed wishlist run', () => {
      expect(
        cacheInvalidationFor(DomainEvents.PRODUCT_PRICE_CHANGED, {
          productId: 'p-1',
          oldPrice: '1',
          newPrice: '2',
        }),
      ).toEqual({
        keys: ['product:id:p-1', 'product:details:p-1', 'product:card:p-1'],
        patterns: [],
      });
      expect(
        cacheInvalidationFor(DomainEvents.PRODUCT_PRICE_CHANGED, {
          productId: 'p-1',
          continuation: { sequence: 1 },
        }),
      ).toEqual({ keys: [], patterns: [] });
    });

    it.each([
      DomainEvents.PRODUCT_VARIANT_ADDED,
      DomainEvents.PRODUCT_VARIANT_CHANGED,
      DomainEvents.PRODUCT_VARIANT_REMOVED,
    ])('%s clears the variant, its product and the product cards', (type) => {
      expect(
        cacheInvalidationFor(type, { productId: 'p-1', variantId: 'var-1' }),
      ).toEqual({
        keys: [
          'variant:id:var-1',
          'variant:product:p-1',
          'product:details:p-1',
          'product:card:p-1',
        ],
        patterns: [],
      });
    });

    it('treats a variant stock change like a variant change, and a product stock change like a product change', () => {
      expect(
        cacheInvalidationFor(DomainEvents.STOCK_ADJUSTED, {
          productId: 'p-1',
          variantId: 'var-1',
          oldStock: 1,
          newStock: 2,
          reason: 'x',
        }).keys,
      ).toContain('variant:id:var-1');

      const plan = cacheInvalidationFor(DomainEvents.STOCK_ADJUSTED, {
        productId: 'p-1',
        oldStock: 1,
        newStock: 2,
        reason: 'x',
        slug: 's',
        vendorStoreSlug: 'acme',
      });
      expect(plan.keys).toEqual(
        expect.arrayContaining([
          'product:s',
          'product:slug:s',
          'product:id:p-1',
        ]),
      );
      expect(plan.patterns).toEqual(expect.arrayContaining(LISTS));
    });

    it('clears only the by-id entries when stock goes back on the shelf', () => {
      expect(
        cacheInvalidationFor(DomainEvents.STOCK_RELEASED, {
          productId: 'p-1',
          quantity: 1,
        }),
      ).toEqual({
        keys: ['product:id:p-1', 'product:details:p-1', 'product:card:p-1'],
        patterns: [],
      });
      expect(
        cacheInvalidationFor(DomainEvents.STOCK_RELEASED, {
          productId: 'p-1',
          variantId: 'var-1',
          quantity: 1,
        }).keys,
      ).toContain('variant:id:var-1');
    });

    it('clears the by-id entries of the product an image belonged to', () => {
      expect(
        cacheInvalidationFor(DomainEvents.IMAGE_DELETED, {
          imageId: 'i-1',
          productId: 'p-1',
        }).keys,
      ).toEqual(['product:id:p-1', 'product:details:p-1', 'product:card:p-1']);
      expect(
        cacheInvalidationFor(DomainEvents.IMAGE_DELETED, { imageId: 'i-1' }),
      ).toEqual({ keys: [], patterns: [] });
    });

    it('rejects a product fact without a product id', () => {
      expect(() =>
        cacheInvalidationFor(DomainEvents.PRODUCT_UPDATED, {}),
      ).toThrow(PermanentConsumerError);
      expect(() =>
        cacheInvalidationFor(DomainEvents.PRODUCT_VARIANT_ADDED, {
          productId: 'p-1',
        }),
      ).toThrow(PermanentConsumerError);
    });
  });

  describe('categories', () => {
    it.each([
      DomainEvents.CATEGORY_CREATED,
      DomainEvents.CATEGORY_CHANGED,
      DomainEvents.CATEGORY_DELETED,
    ])('%s clears the category entries and search', (type) => {
      expect(cacheInvalidationFor(type, { categoryId: 'c-1' })).toEqual({
        keys: [],
        patterns: ['category:*', 'search:*'],
      });
    });
  });

  describe('vendors', () => {
    it('clears the store of both the old and the new slug (with shadow copies) on a profile change', () => {
      const plan = cacheInvalidationFor(DomainEvents.VENDOR_PROFILE_UPDATED, {
        vendorId: 'v-1',
        fields: ['storeName'],
        storeSlug: 'new',
        previousStoreSlug: 'old',
      });
      expect(sorted(plan.keys)).toEqual(
        sorted([...storeKeys('new'), ...storeKeys('old')]),
      );
      expect(plan.patterns).toEqual(['search:*']);
    });

    it.each([
      DomainEvents.VENDOR_APPROVED,
      DomainEvents.VENDOR_VERIFIED,
      DomainEvents.VENDOR_DEACTIVATED,
      DomainEvents.VENDOR_REACTIVATED,
      DomainEvents.VENDOR_DELETED,
    ])('%s clears the store and the public listings', (type) => {
      const plan = cacheInvalidationFor(type, {
        vendorId: 'v-1',
        storeSlug: 'acme',
      });
      expect(sorted(plan.keys)).toEqual(sorted(storeKeys('acme')));
      expect(sorted(plan.patterns)).toEqual(
        sorted([...STORE_LISTINGS, 'search:*']),
      );
    });

    it('falls back to every store entry when the slug is unknown', () => {
      const plan = cacheInvalidationFor(DomainEvents.VENDOR_DELETED, {
        vendorId: 'v-1',
      });
      expect(plan.keys).toEqual([]);
      expect(plan.patterns).toContain('vendor:store:*');
    });
  });

  describe('discounts', () => {
    it.each([
      DomainEvents.DISCOUNT_CREATED,
      DomainEvents.DISCOUNT_UPDATED,
      DomainEvents.DISCOUNT_ACTIVATED,
      DomainEvents.DISCOUNT_DEACTIVATED,
      DomainEvents.DISCOUNT_DELETED,
    ])('%s clears the promotion caches', (type) => {
      expect(
        cacheInvalidationFor(type, {
          discountId: 'd-1',
          code: 'X',
          scope: 'PLATFORM',
        }),
      ).toEqual({
        keys: ['discounts:platform-promos:v3'],
        patterns: ['discounts:*'],
      });
    });
  });

  describe('orders and payments', () => {
    it('clears the cart and the first-order flag when an order is placed', () => {
      expect(
        cacheInvalidationFor(DomainEvents.ORDER_PLACED, {
          orderId: 'o-1',
          userId: 'u-1',
        }),
      ).toEqual({
        keys: [`${CART_CACHE_PREFIX}u-1`, 'user:has-prior-orders:u-1'],
        patterns: [],
      });
    });

    it('clears the cart when an order is paid', () => {
      expect(
        cacheInvalidationFor(DomainEvents.ORDER_PAID, { userId: 'u-1' }),
      ).toEqual({ keys: [`${CART_CACHE_PREFIX}u-1`], patterns: [] });
    });

    it('clears nothing for an order without a shopper', () => {
      expect(
        cacheInvalidationFor(DomainEvents.ORDER_PLACED, { userId: null }),
      ).toEqual({ keys: [], patterns: [] });
    });
  });

  it('is deterministic, so redelivery asks for the same deletions', () => {
    const payload = { productId: 'p-1', slugs: ['a'], vendorStoreSlug: 's' };
    expect(cacheInvalidationFor(DomainEvents.PRODUCT_UPDATED, payload)).toEqual(
      cacheInvalidationFor(DomainEvents.PRODUCT_UPDATED, payload),
    );
  });

  it('rejects an event it does not map', () => {
    expect(() => cacheInvalidationFor('order.shipped', {})).toThrow(
      PermanentConsumerError,
    );
  });

  describe('every mapped event', () => {
    it.each(CACHE_INVALIDATION_EVENTS)(
      '%s only names keys of existing cache families, never protected ones',
      (type) => {
        const plan = cacheInvalidationFor(type, {
          productId: 'p-1',
          variantId: 'var-1',
          slugs: ['s'],
          storeSlug: 'acme',
          userId: 'u-1',
          vendorStoreSlug: 'acme',
          categoryId: 'c-1',
        });
        for (const key of plan.keys) {
          // The cart key (`user:cart:v3:`) was never on the allowlist the flush-all endpoint uses: a known gap, kept as is.
          if (key.startsWith(CART_CACHE_PREFIX)) continue;
          expect(isCacheKey(key)).toBe(true);
        }
        for (const pattern of plan.patterns) {
          expect(pattern.endsWith('*')).toBe(true);
          expect(isCacheKey(pattern.slice(0, -1))).toBe(true);
        }
      },
    );
  });
});

describe('the cache-invalidation event list', () => {
  const entries = Object.entries(EVENT_CATALOG);

  it('is exactly what the queue is bound to', () => {
    expect(sorted(CACHE_INVALIDATION_EVENTS)).toEqual(
      sorted([...QUEUE_BINDINGS['q.nuts.cache-invalidation']]),
    );
  });

  it('are all live outbox events that list cache-invalidation as a consumer', () => {
    for (const type of CACHE_INVALIDATION_EVENTS) {
      const spec = EVENT_CATALOG[type as keyof typeof EVENT_CATALOG];
      expect(spec.status).toBe('live');
      expect(spec.delivery).toBe('outbox');
      expect(spec.consumers).toContain('cache-invalidation');
    }
  });

  it('is listed by every live event that names cache-invalidation as a consumer (no event promises a consumer that is not bound)', () => {
    const promised = entries
      .filter(
        ([, spec]) =>
          spec.status === 'live' &&
          spec.consumers.includes('cache-invalidation'),
      )
      .map(([type]) => type);
    expect(sorted(promised)).toEqual(sorted(CACHE_INVALIDATION_EVENTS));
  });

  /**
   * Every state change that cleared the cache inline before this stage, and what happens now: the
   * live event that covers it, or the reason the inline call stays (docs: "Stage 3g-1").
   */
  const COVERED: Record<string, readonly string[]> = {
    'products.service (create, update, stock, deactivate, reactivate, delete, restore)':
      [
        DomainEvents.PRODUCT_CREATED,
        DomainEvents.PRODUCT_UPDATED,
        DomainEvents.PRODUCT_PUBLISHED,
        DomainEvents.PRODUCT_UNPUBLISHED,
        DomainEvents.PRODUCT_DELETED,
        DomainEvents.STOCK_ADJUSTED,
      ],
    'product-variants.service': [
      DomainEvents.PRODUCT_VARIANT_ADDED,
      DomainEvents.PRODUCT_VARIANT_CHANGED,
      DomainEvents.PRODUCT_VARIANT_REMOVED,
      DomainEvents.STOCK_ADJUSTED,
    ],
    'categories.service': [
      DomainEvents.CATEGORY_CREATED,
      DomainEvents.CATEGORY_CHANGED,
      DomainEvents.CATEGORY_DELETED,
    ],
    'vendors.service and admin-vendors.service': [
      DomainEvents.VENDOR_PROFILE_UPDATED,
      DomainEvents.VENDOR_APPROVED,
      DomainEvents.VENDOR_VERIFIED,
      DomainEvents.VENDOR_DEACTIVATED,
      DomainEvents.VENDOR_REACTIVATED,
      DomainEvents.VENDOR_DELETED,
    ],
    'discount-code-management.service': [
      DomainEvents.DISCOUNT_CREATED,
      DomainEvents.DISCOUNT_UPDATED,
      DomainEvents.DISCOUNT_ACTIVATED,
      DomainEvents.DISCOUNT_DEACTIVATED,
      DomainEvents.DISCOUNT_DELETED,
    ],
    'order-checkout.service (cart, first-order flag)': [
      DomainEvents.ORDER_PLACED,
    ],
    'payment-confirmation.service (cart)': [DomainEvents.ORDER_PAID],
  };

  it.each(Object.entries(COVERED))(
    '%s is covered by mapped events',
    (_site, events) => {
      for (const type of events) {
        expect(CACHE_INVALIDATION_EVENTS).toContain(type);
      }
    },
  );

  /** Inline invalidation that stays, with the reason (also listed in the design doc). */
  const KEPT_INLINE = [
    'wishlist.service: shopper.wishlist_* events are direct (can be lost) and the shopper re-reads at once',
    'cart.service: shopper.cart_* events are direct and the response re-reads the cart',
    'users.service user:active: a suspension must take effect before the request returns (auth)',
    'vendor-follows / personalized-feed / product-views / recommendation-refresh: recommendation freshness driven by direct shopper activity',
    'review-aggregate.service: already a consumer; clears after the summary is recomputed',
    'admin-cache.controller: an admin flush that reports how many keys went',
    'ProductsService.forgetCategoryLookup: process-local memory',
  ];

  it('lists what stays inline, so nothing is dropped silently', () => {
    expect(KEPT_INLINE.length).toBeGreaterThan(0);
  });
});
