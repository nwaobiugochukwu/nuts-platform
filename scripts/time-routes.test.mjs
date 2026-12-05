import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillPath, findings, median, selectGetRoutes } from './time-routes.mjs';

test('median picks the middle value and copes with nothing', () => {
  assert.equal(median([30, 10, 20]), 20);
  assert.equal(median([]), 0);
});

test('fillPath fills every parameter, or gives up when one is missing', () => {
  assert.equal(fillPath('/products/{slug}/reviews', { slug: 'a b' }), '/products/a%20b/reviews');
  assert.equal(fillPath('/vendors/{storeSlug}/products', {}), undefined);
  assert.equal(fillPath('/categories', {}), '/categories');
});

test('selectGetRoutes keeps GET routes and leaves out admin, streams and docs', () => {
  const doc = { paths: {
    '/api/v1/categories': { get: { tags: ['CATEGORIES'] } },
    '/api/v1/admin/users': { get: {} },
    '/api/v1/notifications/stream': { get: {} },
    '/api/v1/orders': { post: {} },
    '/api/v1/health/ready': { get: {} },
  } };
  assert.deepEqual(selectGetRoutes(doc).map((r) => r.path), ['/api/v1/categories']);
});

test('findings sorts the slow and the large and flags public routes without cache headers', () => {
  const row = (over) => ({ route: '/x', status: 200, cold: 10, warm: 10, bytes: 1000, cacheControl: '', authenticated: false, ...over });
  const f = findings([
    row({ route: '/fast', cacheControl: 'public, max-age=30' }),
    row({ route: '/slow', warm: 400 }),
    row({ route: '/slower', warm: 900 }),
    row({ route: '/cold-only', cold: 500, warm: 20 }),
    row({ route: '/big', bytes: 90_000 }),
    row({ route: '/mine', authenticated: true }),
    row({ route: '/broken', status: 500 }),
  ]);
  assert.deepEqual(f.slow.map((r) => r.route), ['/slower', '/slow']);
  assert.deepEqual(f.cold.map((r) => r.route), ['/cold-only']);
  assert.deepEqual(f.big.map((r) => r.route), ['/big']);
  assert.ok(f.uncached.some((r) => r.route === '/slow'));
  assert.ok(!f.uncached.some((r) => r.route === '/fast' || r.route === '/mine'));
  assert.deepEqual(f.failing.map((r) => r.route), ['/broken']);
});
