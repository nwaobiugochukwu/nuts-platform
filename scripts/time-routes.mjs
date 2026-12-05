#!/usr/bin/env node
// Times every GET route the running API documents (its OpenAPI document), as a customer and as a
// vendor, and lists the slow, the large and the ones that tell browsers nothing about caching.
//
//   node scripts/time-routes.mjs [baseUrl] [--runs 5] [--slow 150] [--json out.json]
//
// baseUrl defaults to http://localhost:3001. Sign-in uses the demo accounts (DEMO_PASSWORD, default
// DemoPass#2026). Routes that need an id are filled from real data found through the list routes;
// routes it cannot fill are listed as skipped. Admin routes are not timed (no demo admin exists).
// The first call to a route is the "cold" number, the median of the rest is the "warm" number.
import { pathToFileURL } from 'node:url';

const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

export const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};

/** Fills `{name}` segments from `samples`; returns undefined when a value is missing. */
export function fillPath(path, samples) {
  let missing = false;
  const filled = path.replace(/\{([^}]+)\}/g, (_, name) => {
    const value = samples[name];
    if (value === undefined) missing = true;
    return encodeURIComponent(value ?? '');
  });
  return missing ? undefined : filled;
}

/** Which routes to look at: GET, not admin, not a stream, not the docs themselves. */
export function selectGetRoutes(openApi) {
  return Object.entries(openApi?.paths ?? {})
    .filter(([path, methods]) => methods?.get)
    .map(([path, methods]) => ({ path, security: methods.get.security, tag: methods.get.tags?.[0] ?? '' }))
    .filter(({ path }) => !/\/admin\b|\/admin\/|\/stream|\/events|\/docs|\/metrics|\/health|\/unsubscribe|\/export/.test(path))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** Turns raw measurements into the findings worth acting on. */
export function findings(rows, { slowMs = 150, bigBytes = 50_000 } = {}) {
  return {
    slow: rows.filter((r) => r.warm >= slowMs).sort((a, b) => b.warm - a.warm),
    cold: rows.filter((r) => r.cold >= slowMs * 2 && r.warm < slowMs).sort((a, b) => b.cold - a.cold),
    big: rows.filter((r) => r.bytes >= bigBytes).sort((a, b) => b.bytes - a.bytes),
    uncached: rows.filter((r) => r.status === 200 && !r.cacheControl && !r.authenticated),
    failing: rows.filter((r) => r.status >= 400 && r.status !== 401 && r.status !== 403 && r.status !== 404),
  };
}

async function login(base, headers, email, password, path) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) return undefined;
  return (await res.json())?.data?.accessToken;
}

export async function timeRoutes(base, { runs = 5, pauseMs = 120, fetchImpl = fetch, log = () => {} } = {}) {
  const origin = 'http://localhost:5173';
  const headers = { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US', Accept: 'application/json', Origin: origin, Referer: `${origin}/`, 'Accept-Encoding': 'gzip' };
  const password = process.env.DEMO_PASSWORD ?? 'DemoPass#2026';
  const docs = await fetchImpl(`${base}/api/docs-json`, { headers });
  if (!docs.ok) return { skipped: `the API does not serve its documentation (HTTP ${docs.status})` };
  const routes = selectGetRoutes(await docs.json());

  const customer = await login(base, headers, 'demo.customer@nuts.example', password, '/api/v1/auth/login');
  const vendor = await login(base, headers, 'demo.vendor@nuts.example', password, '/api/v1/vendors/auth/login');
  const call = async (path, token) => {
    const started = process.hrtime.bigint();
    let res;
    try {
      res = await fetchImpl(`${base}${path}`, { headers: token ? { ...headers, Authorization: `Bearer ${token}` } : headers });
    } catch {
      return { ms: 0, status: 0, bytes: 0, headers: new Headers() };
    }
    const body = await res.arrayBuffer();
    return { ms: Number(process.hrtime.bigint() - started) / 1e6, status: res.status, bytes: body.byteLength, headers: res.headers, body };
  };
  const json = async (path, token) => {
    const r = await call(path, token);
    try { return JSON.parse(Buffer.from(r.body ?? []).toString('utf8')); } catch { return undefined; }
  };

  // Real ids to fill the {params} with.
  const feed = await json('/api/v1/discover?limit=1');
  const product = feed?.data?.[0];
  const orders = customer ? await json('/api/v1/orders?limit=1', customer) : undefined;
  const samples = {
    productId: product?.id,
    slug: product?.slug,
    storeSlug: product?.vendor?.storeSlug,
    handle: product?.vendor?.storeSlug,
    id: orders?.data?.[0]?.id,
    orderId: orders?.data?.[0]?.id,
  };

  const rows = [];
  const skipped = [];
  for (const route of routes) {
    const path = fillPath(route.path, samples);
    if (!path) { skipped.push(route.path); continue; }
    const needsAuth = Array.isArray(route.security) && route.security.length > 0;
    const asVendor = /\/vendors\/(account|me|products|orders|wallet|analytics|discounts|notifications)|\/vendor\//.test(route.path);
    const token = needsAuth ? (asVendor ? vendor : customer) : customer;
    // Public routes are timed as a guest; routes that need a session as the matching demo account.
    const sendToken = needsAuth ? token : undefined;
    if (needsAuth && !token) { skipped.push(route.path); continue; }
    const samplesMs = [];
    let last;
    for (let i = 0; i < runs; i += 1) {
      last = await call(path, sendToken);
      if (last.status === 429) { await new Promise((r) => setTimeout(r, 2000)); last = await call(path, sendToken); }
      samplesMs.push(last.ms);
      await new Promise((r) => setTimeout(r, pauseMs));
    }
    const row = {
      route: route.path,
      status: last.status,
      cold: Math.round(samplesMs[0]),
      warm: Math.round(median(samplesMs.slice(1))),
      bytes: last.bytes,
      cacheControl: last.headers.get('cache-control') ?? '',
      authenticated: needsAuth,
    };
    rows.push(row);
    log(row);
  }
  return { rows, skipped, routes: routes.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
  const base = args.find((a, i) => !a.startsWith('--') && !['--runs', '--slow', '--json'].includes(args[i - 1])) ?? 'http://localhost:3001';
  const result = await timeRoutes(base, { runs: Number(opt('--runs', 5)) });
  if (result.skipped && !result.rows) { console.log(`Nothing timed: ${result.skipped}`); process.exit(0); }
  const f = findings(result.rows, { slowMs: Number(opt('--slow', 150)) });
  const line = (r) => `${String(r.cold).padStart(6)} ms cold ${String(r.warm).padStart(6)} ms warm ${String(r.status).padStart(4)} ${String(Math.round(r.bytes / 1024)).padStart(5)} KB  ${r.authenticated ? 'auth ' : 'public'}  ${r.route}`;
  console.log(`Timed ${result.rows.length} of ${result.routes} GET routes (${result.skipped.length} skipped for lack of an id or a session).\n`);
  const show = (title, rows) => { console.log(`${title} (${rows.length})`); rows.slice(0, 25).forEach((r) => console.log('  ' + line(r))); console.log(''); };
  show('SLOW when warm', f.slow);
  show('SLOW only the first time (cold)', f.cold);
  show('LARGE responses', f.big);
  show('PUBLIC routes with no Cache-Control', f.uncached);
  show('FAILING (not 401/403/404)', f.failing);
  const jsonPath = opt('--json');
  if (jsonPath) { const { writeFileSync } = await import('node:fs'); writeFileSync(jsonPath, JSON.stringify(result, null, 2)); console.log(`Wrote ${jsonPath}`); }
}
