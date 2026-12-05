import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoutes, pickSamples, warm } from './warm-web-routes.mjs';

test('buildRoutes always includes the fixed pages and adds the dynamic ones it has data for', () => {
  const bare = buildRoutes();
  assert.ok(bare.includes('/') && bare.includes('/auth/login') && bare.includes('/category'));
  assert.ok(!bare.some((r) => r.startsWith('/product/')));

  const full = buildRoutes({ rootSlug: 'fashion', childSlug: 'shoes', productSlug: 'boot', storeSlug: 'kuti' });
  for (const route of ['/category/fashion', '/category/fashion/shoes', '/product/boot', '/vendor/kuti']) {
    assert.ok(full.includes(route), route);
  }
});

test('screens behind a sign-in are visited too, with a well-formed id for the detail pages', () => {
  const routes = buildRoutes();
  for (const route of ['/order', '/wallet', '/account', '/vendor/product', '/admin/product', '/auth/admin/login']) {
    assert.ok(routes.includes(route), route);
  }
  assert.ok(routes.some((r) => /^\/order\/[0-9a-f-]{36}$/.test(r)));
});

test('--storefront-only leaves out the vendor and admin screens but keeps the signed-in storefront', () => {
  const routes = buildRoutes({ storefrontOnly: true });
  assert.ok(routes.includes('/order') && routes.includes('/wallet'));
  assert.ok(!routes.some((r) => r.startsWith('/vendor/product') || r.startsWith('/admin')));
});

test('a child category is only visited together with its parent', () => {
  assert.ok(!buildRoutes({ childSlug: 'shoes' }).some((r) => r.includes('shoes')));
});

test('pickSamples prefers a category that has sub-categories', () => {
  const picked = pickSamples(
    { data: [{ slug: 'leaf', children: [] }, { slug: 'fashion', children: [{ slug: 'shoes' }] }] },
    { data: [{ slug: 'boot', vendor: { storeSlug: 'kuti' } }] },
  );
  assert.deepEqual(picked, { rootSlug: 'fashion', childSlug: 'shoes', productSlug: 'boot', storeSlug: 'kuti' });
});

test('pickSamples copes with empty or failed responses', () => {
  assert.deepEqual(pickSamples(undefined, undefined), {
    rootSlug: undefined,
    childSlug: undefined,
    productSlug: undefined,
    storeSlug: undefined,
  });
});

test('warm visits every route once, in order, and reports failures instead of throwing', async () => {
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(String(url));
    if (String(url).includes('/api/v1/categories')) return { ok: true, json: async () => ({ data: [] }) };
    if (String(url).includes('/api/v1/discover')) return { ok: true, json: async () => ({ data: [] }) };
    if (String(url).endsWith('/cart')) throw new Error('refused');
    return { status: 200, ok: true, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const results = await warm('http://localhost:5173', {
    apiUrl: 'http://localhost:3001/api/v1',
    quiet: true,
    fetchImpl,
  });
  const pages = seen.filter((u) => u.startsWith('http://localhost:5173'));
  assert.equal(pages.length, buildRoutes().length);
  assert.equal(results.find((r) => r.route === '/cart').status, 0);
  assert.equal(results.find((r) => r.route === '/').status, 200);
});
