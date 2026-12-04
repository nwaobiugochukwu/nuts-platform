#!/usr/bin/env node
// Visits the storefront and sign-in pages of the running dev web app once, so Next.js compiles
// each route now instead of on somebody's first click (measured 4 Dec 2026: the first visit to a
// route took 3 to 7 seconds, the next ones 0.2 to 1 second).
//
//   node scripts/warm-web-routes.mjs [webUrl] [--api <url>] [--quiet]
//
// webUrl defaults to http://localhost:5173 and the api to http://localhost:3001/api/v1. It looks
// up a real category, product and store from the api so the dynamic pages are compiled too. It
// never fails the command it is chained to: a route that does not answer is reported and skipped.
// Pages that need a signed-in user (account, vendor and admin screens) cannot be warmed this way;
// they compile on the first visit after signing in.
import { pathToFileURL } from 'node:url';

const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

/** The pages to visit, given a sample of real data (any part may be missing). */
export function buildRoutes({ rootSlug, childSlug, productSlug, storeSlug } = {}) {
  const routes = [
    '/',
    '/discover',
    '/search',
    '/category',
    '/product',
    '/vendor',
    '/cart',
    '/checkout',
    '/wishlist',
    '/vouchers',
    '/auth/login',
    '/auth/register',
    '/auth/forgot-password',
    '/auth/vendor/login',
    '/auth/vendor/register',
  ];
  if (rootSlug) routes.push(`/category/${rootSlug}`);
  if (rootSlug && childSlug) routes.push(`/category/${rootSlug}/${childSlug}`);
  if (productSlug) routes.push(`/product/${productSlug}`);
  if (storeSlug) routes.push(`/vendor/${storeSlug}`);
  return routes;
}

/** Picks the sample data out of the api's category tree and product list responses. */
export function pickSamples(categoryTree, productList) {
  const roots = Array.isArray(categoryTree?.data) ? categoryTree.data : [];
  const root = roots.find((c) => (c.children ?? c.subCategories ?? []).length > 0) ?? roots[0];
  const child = (root?.children ?? root?.subCategories ?? [])[0];
  const product = Array.isArray(productList?.data) ? productList.data[0] : undefined;
  return {
    rootSlug: root?.slug,
    childSlug: child?.slug,
    productSlug: product?.slug,
    storeSlug: product?.vendor?.storeSlug,
  };
}

export async function warm(
  webUrl,
  { apiUrl, quiet = false, fetchImpl = fetch, timeoutMs = 120_000, log = console.log } = {},
) {
  const web = new URL(webUrl);
  const headers = { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en', Origin: web.origin };
  const getJson = async (path) => {
    try {
      const res = await fetchImpl(`${apiUrl}${path}`, { headers, signal: AbortSignal.timeout(15_000) });
      return res.ok ? await res.json() : undefined;
    } catch {
      return undefined;
    }
  };
  const [tree, products] = await Promise.all([getJson('/categories'), getJson('/discover?limit=1')]);
  const routes = buildRoutes(pickSamples(tree, products));

  const results = [];
  for (const route of routes) {
    const started = Date.now();
    let status = 0;
    try {
      const res = await fetchImpl(`${web.origin}${route}`, {
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = res.status;
      await res.arrayBuffer();
    } catch {
      status = 0;
    }
    const ms = Date.now() - started;
    results.push({ route, status, ms });
    if (!quiet) log(`${String(status || 'no answer').padEnd(9)} ${String(ms).padStart(6)} ms  ${route}`);
  }
  return results;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const quiet = args.includes('--quiet');
  const apiIndex = args.indexOf('--api');
  const apiUrl = apiIndex >= 0 ? args[apiIndex + 1] : 'http://localhost:3001/api/v1';
  const webUrl = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--api') ?? 'http://localhost:5173';
  const started = Date.now();
  const results = await warm(webUrl, { apiUrl, quiet });
  const failed = results.filter((r) => r.status === 0 || r.status >= 500);
  console.log(
    `Warmed ${results.length - failed.length}/${results.length} pages in ${((Date.now() - started) / 1000).toFixed(1)} s.` +
      (failed.length ? ` Skipped: ${failed.map((r) => r.route).join(', ')}` : ''),
  );
}
