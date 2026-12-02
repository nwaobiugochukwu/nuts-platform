/**
 * Redis holds more than the cache: one-time codes, login attempts, rate-limit counters, cron
 * and stampede locks, session records, buffered analytics events, deduplication windows and the
 * platform's maintenance flags all live in the same database. "Clear the cache" must touch only
 * the first list below. A new cache family has to be added here to be cleared; forgetting one
 * leaves entries to expire on their own, whereas the opposite mistake (clearing everything)
 * logs people out, resets rate limits and loses buffered data.
 */

/** Key prefixes written through CacheService as cache entries. */
export const CACHE_KEY_PREFIXES = [
  'product:',
  'products:',
  'variant:',
  'category:',
  'categories:',
  'vendor:store:',
  'vendor:profile:',
  'vendor:analytics:',
  'vendors:public:',
  'order:summary:',
  'order:stats:',
  'discount:code:',
  'discounts:',
  'promotion:list',
  'user:profile:',
  'user:stats:',
  'user:active:',
  'user:has-prior-orders:',
  'admin:analytics:',
  'recommendations:',
  'search:',
  'feature:flags',
  'config:cache',
  // Stale-while-revalidate copies and the single-flight locks CacheService creates itself.
  'stale:',
  'cache:',
] as const;

/**
 * Key prefixes that are NOT cache and must never be cleared by a cache invalidation, even if a
 * future CACHE_KEY_PREFIXES entry were broad enough to match them.
 */
export const PROTECTED_KEY_PREFIXES = [
  'otp:',
  'admin:action:',
  'vendor:password-reset:',
  'vendor:registration:',
  'auth:',
  'login:',
  'refresh:',
  'ratelimit:',
  'cron:lock:',
  'lock:',
  'nuts:',
  'sse:',
  'tracking:',
  'lowstock:',
  'weekly-summary:',
  'announcement:',
  'platform:',
] as const;
