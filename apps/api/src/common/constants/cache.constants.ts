export const CATEGORY_TREE = () => 'category:tree';
export const CATEGORY_BY_SLUG = (slug: string) => `category:${slug}`;
export const CATEGORY_BY_PATH = (path: string) => `category:path:${path}`;
export const PRODUCTS_PUBLIC = (page: number, limit: number) =>
  `products:public:page:${page}:limit:${limit}`;
/** A shopper's cached cart is `${CART_CACHE_PREFIX}${userId}`. */
export const CART_CACHE_PREFIX = 'user:cart:v3:';
export const PRODUCT_BY_SLUG = (slug: string) => `product:${slug}`;
export const VENDOR_STORE = (storeSlug: string) =>
  `vendor:store:${storeSlug}:v3`;
export const VENDOR_STORE_PRODUCTS = (storeSlug: string) =>
  `vendor:store:${storeSlug}:products:v3`;

// ── TTL Constants ─────────────────────────────────────────────────
// Every write that changes catalogue data clears the matching entries (directly and through the
// cache-invalidation consumer), so entries can live for minutes in development too. A 15 second
// lifetime made nearly every read a cold one (measured 4 Dec 2026: 360 to 480 ms cold against 20 to
// 40 ms warm). The one thing that does not clear caches is data loaded straight into the database
// with SQL; `scripts/dev-data/run.sh` and `npm run cache:flush` clear them after such a change.
// In production the lifetimes are longer still (30 minutes to 1 hour).
const isDev = process.env.NODE_ENV === 'development';
export const CATEGORY_TTL = isDev ? 300 : 3600; // 5 minutes in dev, 1 hour in prod
export const PRODUCT_TTL = isDev ? 120 : 1800; // 2 minutes in dev, 30 minutes in prod
export const VENDOR_STORE_TTL = isDev ? 300 : 3600; // 5 minutes in dev, 1 hour in prod
