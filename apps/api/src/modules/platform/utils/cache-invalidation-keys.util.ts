import {
  CART_CACHE_PREFIX,
  PRODUCT_BY_SLUG,
  VENDOR_STORE,
  VENDOR_STORE_PRODUCTS,
} from '@api/common/constants/cache.constants';
import { CacheKeys } from '@api/infrastructure/cache/cache.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';

/**
 * What a domain event clears from the shared cache: exact keys, and glob prefixes (`family:*`) that
 * `CacheService.delByPattern` scans for. Only existing cache families are used (see
 * `cache-key.constants.ts`); nothing here invents a key.
 */
export interface CacheInvalidationPlan {
  keys: string[];
  patterns: string[];
}

/** Listings that embed product data (and the category counts that depend on it). */
const PRODUCT_LIST_PATTERNS = [
  'product:list:public:*',
  'products:trending:*',
  'products:public:*',
  'category:*',
  'categories:*',
] as const;

/** Cached search queries (`search:<namespace>:...`), 15 minutes at most. */
const SEARCH_PATTERN = 'search:*';

/** Public store listings, and the stale-while-revalidate copy `wrapStale` keeps of them. */
const PUBLIC_VENDOR_LIST_PATTERNS = [
  'vendors:public:*',
  'stale:vendors:public:*',
] as const;
const PUBLIC_PRODUCT_LIST_PATTERN = 'products:public:*';

const DISCOUNT_KEYS = ['discounts:platform-promos:v3'] as const;
const DISCOUNT_PATTERN = 'discounts:*';

const hasPriorOrdersKey = (userId: string): string =>
  `user:has-prior-orders:${userId}`;
const cartKey = (userId: string): string => `${CART_CACHE_PREFIX}${userId}`;

/** `wrapStale` writes a second, long-lived copy under `stale:<key>`; it goes together with its primary key. */
const withShadow = (key: string): string[] => [key, `stale:${key}`];

/** The product's own cards and its variant-independent entries, by id. */
const productByIdKeys = (productId: string): string[] => [
  `product:id:${productId}`,
  `${CacheKeys.PRODUCT_DETAILS}${productId}`,
  `${CacheKeys.PRODUCT_CARD}${productId}`,
];

const variantKeys = (productId: string, variantId: string): string[] => [
  `${CacheKeys.VARIANT_DETAILS}${variantId}`,
  `${CacheKeys.VARIANT_PRODUCT}${productId}`,
  `${CacheKeys.PRODUCT_DETAILS}${productId}`,
  `${CacheKeys.PRODUCT_CARD}${productId}`,
];

/** The store page and store product list of one slug, with their shadow copies. */
const storeKeys = (storeSlug: string): string[] => [
  ...withShadow(VENDOR_STORE(storeSlug)),
  ...withShadow(VENDOR_STORE_PRODUCTS(storeSlug)),
];

interface ProductFields {
  productId?: string;
  slugs?: string[];
  vendorStoreSlug?: string;
  variantId?: string;
  slug?: string;
}

interface VendorFields {
  storeSlug?: string;
  previousStoreSlug?: string;
}

interface UserFields {
  userId?: string | null;
}

function required(value: string | null | undefined, what: string): string {
  if (!value) throw new PermanentConsumerError(`${what} is missing`);
  return value;
}

const unique = (values: string[]): string[] => [...new Set(values)];

/**
 * A product's page, lists and (when known) its store's product list. `slugs` are the slugs that had
 * a cached page; without them the by-slug pages cannot be named, so every `product:*` entry goes.
 */
function productFact(p: ProductFields): CacheInvalidationPlan {
  const productId = required(p.productId, 'productId');
  const slugs = (p.slugs ?? []).filter(Boolean);
  const keys = [
    ...slugs.flatMap((slug) => [PRODUCT_BY_SLUG(slug), `product:slug:${slug}`]),
    `product:id:${productId}`,
    ...(p.vendorStoreSlug
      ? withShadow(VENDOR_STORE_PRODUCTS(p.vendorStoreSlug))
      : []),
  ];
  const patterns: string[] = [...PRODUCT_LIST_PATTERNS, SEARCH_PATTERN];
  if (slugs.length === 0) patterns.push('product:*');
  return { keys: unique(keys), patterns: unique(patterns) };
}

/** A vendor's store entries, plus the public listings when moderation or deletion changes who is visible. */
function vendorFact(
  p: VendorFields,
  options: { listings: boolean },
): CacheInvalidationPlan {
  const slugs = unique(
    [p.storeSlug, p.previousStoreSlug].filter((s): s is string => !!s),
  );
  const keys = slugs.flatMap(storeKeys);
  const patterns: string[] = [SEARCH_PATTERN];
  if (slugs.length === 0) patterns.push('vendor:store:*');
  if (options.listings) {
    patterns.push(...PUBLIC_VENDOR_LIST_PATTERNS, PUBLIC_PRODUCT_LIST_PATTERN);
  }
  return { keys: unique(keys), patterns: unique(patterns) };
}

type Handler = (payload: never) => CacheInvalidationPlan;

/**
 * Event type to what it clears. This table is the only place the mapping lives: the consumer's
 * bindings, the catalog and the inventory in docs/architecture/event-driven-design.md all follow it.
 * `review.*` is deliberately absent: the review-aggregate consumer clears the review list after it
 * has recomputed the rating summary the list carries.
 */
const HANDLERS: Record<string, Handler> = {
  [DomainEvents.PRODUCT_CREATED]: productFact,
  [DomainEvents.PRODUCT_UPDATED]: productFact,
  [DomainEvents.PRODUCT_PUBLISHED]: productFact,
  [DomainEvents.PRODUCT_UNPUBLISHED]: productFact,
  [DomainEvents.PRODUCT_DELETED]: productFact,
  // A price change always comes with product.updated (lists, slugs); this drops the by-id entries.
  // (A resumed wishlist-alerts run re-publishes it with a `continuation`: nothing new to clear.)
  [DomainEvents.PRODUCT_PRICE_CHANGED]: (
    p: ProductFields & { continuation?: unknown },
  ) => ({
    keys: p.continuation
      ? []
      : productByIdKeys(required(p.productId, 'productId')),
    patterns: [],
  }),
  [DomainEvents.PRODUCT_VARIANT_ADDED]: (p: ProductFields) => variantFact(p),
  [DomainEvents.PRODUCT_VARIANT_CHANGED]: (p: ProductFields) => variantFact(p),
  [DomainEvents.PRODUCT_VARIANT_REMOVED]: (p: ProductFields) => variantFact(p),
  [DomainEvents.STOCK_ADJUSTED]: (p: ProductFields) =>
    p.variantId
      ? variantFact(p)
      : productFact({
          productId: p.productId,
          slugs: p.slug ? [p.slug] : undefined,
          vendorStoreSlug: p.vendorStoreSlug,
        }),
  // Stock handed back by a cancelled order: only the entries that carry the stock count, by id.
  [DomainEvents.STOCK_RELEASED]: (p: ProductFields) =>
    p.variantId
      ? variantFact(p)
      : {
          keys: productByIdKeys(required(p.productId, 'productId')),
          patterns: [],
        },
  [DomainEvents.IMAGE_DELETED]: (p: ProductFields) => ({
    keys: p.productId ? productByIdKeys(p.productId) : [],
    patterns: [],
  }),
  [DomainEvents.CATEGORY_CREATED]: categoryFact,
  [DomainEvents.CATEGORY_CHANGED]: categoryFact,
  [DomainEvents.CATEGORY_DELETED]: categoryFact,
  [DomainEvents.VENDOR_PROFILE_UPDATED]: (p: VendorFields) =>
    vendorFact(p, { listings: false }),
  [DomainEvents.VENDOR_APPROVED]: (p: VendorFields) =>
    vendorFact(p, { listings: true }),
  [DomainEvents.VENDOR_VERIFIED]: (p: VendorFields) =>
    vendorFact(p, { listings: true }),
  [DomainEvents.VENDOR_DEACTIVATED]: (p: VendorFields) =>
    vendorFact(p, { listings: true }),
  [DomainEvents.VENDOR_REACTIVATED]: (p: VendorFields) =>
    vendorFact(p, { listings: true }),
  [DomainEvents.VENDOR_DELETED]: (p: VendorFields) =>
    vendorFact(p, { listings: true }),
  [DomainEvents.DISCOUNT_CREATED]: discountFact,
  [DomainEvents.DISCOUNT_UPDATED]: discountFact,
  [DomainEvents.DISCOUNT_ACTIVATED]: discountFact,
  [DomainEvents.DISCOUNT_DEACTIVATED]: discountFact,
  [DomainEvents.DISCOUNT_DELETED]: discountFact,
  // Checkout emptied the cart, and the shopper now has an order: first-order offers must stop showing.
  [DomainEvents.ORDER_PLACED]: (p: UserFields) =>
    p.userId
      ? { keys: [cartKey(p.userId), hasPriorOrdersKey(p.userId)], patterns: [] }
      : { keys: [], patterns: [] },
  // Payment settled the order (order.paid is the settlement fact), so the cart is stale.
  [DomainEvents.ORDER_PAID]: (p: UserFields) =>
    p.userId
      ? { keys: [cartKey(p.userId)], patterns: [] }
      : { keys: [], patterns: [] },
};

function variantFact(p: ProductFields): CacheInvalidationPlan {
  return {
    keys: variantKeys(
      required(p.productId, 'productId'),
      required(p.variantId, 'variantId'),
    ),
    patterns: [],
  };
}

function categoryFact(): CacheInvalidationPlan {
  return { keys: [], patterns: ['category:*', SEARCH_PATTERN] };
}

function discountFact(): CacheInvalidationPlan {
  return { keys: [...DISCOUNT_KEYS], patterns: [DISCOUNT_PATTERN] };
}

/** The events the cache-invalidation consumer is bound to. */
export const CACHE_INVALIDATION_EVENTS = Object.keys(HANDLERS);

/**
 * The cache entries a fact invalidates. Pure and deterministic, so the same event always yields the
 * same plan: clearing is idempotent and a redelivery is harmless. Throws a permanent error for an
 * event this table does not handle or a payload without the id it needs.
 */
export function cacheInvalidationFor(
  type: string,
  payload: unknown,
): CacheInvalidationPlan {
  const handler = HANDLERS[type];
  if (!handler) {
    throw new PermanentConsumerError(
      `No cache invalidation mapped for ${type}`,
    );
  }
  return (handler as (p: unknown) => CacheInvalidationPlan)(payload ?? {});
}
