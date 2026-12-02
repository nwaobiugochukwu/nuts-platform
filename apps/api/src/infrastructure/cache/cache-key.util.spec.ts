import {
  CACHE_KEY_PREFIXES,
  PROTECTED_KEY_PREFIXES,
} from './cache-key.constants';
import { isCacheKey } from './cache-key.util';

describe('isCacheKey', () => {
  it.each([
    'product:details:123',
    'product:slug:leather-bag',
    'product:id:abc',
    'product:reviews:abc:v2',
    'products:public:page:1:limit:20',
    'products:trending:a:b:c:d:e:f',
    'variant:id:v1',
    'category:tree:v2:false:false',
    'category:path:men/shoes',
    'categories:lookup:map:v2',
    'vendor:store:nuts-store:v3',
    'vendor:store:nuts-store:products:v3',
    'vendor:profile:vendor-1',
    'vendor:analytics:v-1:a:b:c:d',
    'vendors:public:v2:all:all:all',
    'order:summary:o1',
    'discount:code:SAVE10',
    'discounts:platform-promos:v3',
    'user:profile:u1',
    'user:active:u1',
    'user:has-prior-orders:u1',
    'admin:analytics:summary:2026-01-01:2026-02-01',
    'admin:analytics:detail:top-products:a:b',
    'recommendations:for-you:u1',
    'search:suggest:nuts',
    'stale:vendor:store:nuts-store:v3',
    'cache:lock:product:slug:x',
  ])('treats %s as a cache entry', (key) => {
    expect(isCacheKey(key)).toBe(true);
  });

  it.each([
    ['a one-time code', 'otp:v1:user@example.com'],
    ['an admin action code', 'admin:action:setup:abc'],
    ['a vendor password reset code', 'vendor:password-reset:v@example.com'],
    ['a vendor registration code', 'vendor:registration:v@example.com'],
    ['a session record', 'auth:sess:abc'],
    ['a session stamp', 'auth:stamp:abc'],
    ['a refresh grace entry', 'auth:grace:user-1'],
    ['a login attempt counter', 'login:attempts:abcdef'],
    ['an account lock', 'login:locked:abcdef'],
    ['a login delay', 'login:delay:abcdef'],
    ['a blacklisted refresh token', 'refresh:blacklist:jti'],
    ['a rate-limit counter', 'ratelimit:default:1.2.3.4'],
    ['a cron lock', 'cron:lock:processed-events-retention'],
    ['a cron lock (second naming)', 'lock:cron:wishlist-alerts'],
    ['a program heartbeat', 'nuts:heartbeat:queue-worker'],
    ['a live connection counter', 'sse:conn:user-1:abc'],
    ['the buffered product views', 'tracking:product_views:buffer'],
    ['the product views flush lock', 'tracking:product_views:flush_lock'],
    ['a low-stock dedup window', 'lowstock:product:p1'],
    ['a weekly summary dedup', 'weekly-summary:vendor-1:2026-w48'],
    ['the maintenance and registration flags', 'platform:config:governance'],
  ])('never treats %s as cache', (_label, key) => {
    expect(isCacheKey(key)).toBe(false);
  });

  it('does not treat unknown keys as cache (a new family must be added on purpose)', () => {
    expect(isCacheKey('brand-new-family:abc')).toBe(false);
    expect(isCacheKey('')).toBe(false);
  });

  it('keeps vendor cache and vendor secrets apart even though they share the "vendor:" start', () => {
    expect(isCacheKey('vendor:store:s:v3')).toBe(true);
    expect(isCacheKey('vendor:password-reset:x')).toBe(false);
    expect(isCacheKey('vendor:registration:x')).toBe(false);
    expect(isCacheKey('vendor:unlisted:x')).toBe(false);
  });

  it('lets the protected list win if the two lists ever overlap', () => {
    for (const protectedPrefix of PROTECTED_KEY_PREFIXES) {
      expect(isCacheKey(`${protectedPrefix}anything`)).toBe(false);
    }
  });

  it('has no cache prefix that swallows a protected prefix', () => {
    // A cache prefix that is the start of a protected one (e.g. "admin:" vs "admin:action:")
    // would be too broad even though the guard currently hides the overlap.
    for (const cachePrefix of CACHE_KEY_PREFIXES) {
      for (const protectedPrefix of PROTECTED_KEY_PREFIXES) {
        expect(protectedPrefix.startsWith(cachePrefix)).toBe(false);
      }
    }
  });
});
