# API latency budgets

What each kind of read may cost, how to measure it, and what the 5 December 2026 pass found.
The measuring tool is `node scripts/time-routes.mjs` (every documented GET route, cold and warm, with the
size and the cache header); the alerts are in `ops/prometheus/alerts.yml`; the slowest SQL is
`npm run db:slow-queries`.

## The classes

| Class | Examples | Warm budget | Cold budget | How it is kept there |
|---|---|---|---|---|
| Catalogue reads (public) | products, categories, search, vendors, deals | 60 ms | 300 ms | Redis cache-aside with event invalidation, `Cache-Control: public` with stale-while-revalidate |
| Per-viewer reads | campaigns, product deals, cart, for-you | 100 ms | 500 ms | cache the audience-independent part, apply the viewer rules after, `Cache-Control: private` |
| Recommendations | related, for-you | 100 ms | 500 ms | the precomputed `product_affinity` table, not a scan of orders |
| Dashboards (vendor, admin) | analytics, revenue | 150 ms | 1 s | cached 60 s with a lock so one caller computes it |
| Exports and reports | account data export | 300 ms | 1 s | rate limited; move to a background job and a download link if it grows |

Writes are not on this list: they are judged by their transaction, not by a cache.

## Findings, 5 December 2026 (61 documented GET routes, 0 skipped)

- Nothing slow when warm except the account data export (178 ms, 146 KB), which is a deliberate full export.
- Cold only: vendor analytics (835 ms: follower and viewer aggregates, cached 60 s), for-you (601 ms,
  personalised, built from the viewer's history), trending (417 ms once per cache lifetime).
- Public routes with no `Cache-Control` before the pass: the product list and the campaigns. Both now
  have one (`public, max-age=30` for the list, `private, max-age=30` for campaigns, which differ per viewer).
  The rest are tiny or depend on their input (referral validation, VAPID key, autocomplete, follower count).
- The three that answer 400 are routes that need a parameter; the timing tool calls them without one.

- N+1 check: after browsing every storefront page, the product, variant and image statements ran about
  500 times each, one batched statement per request each, so no read loops over rows. The large call
  counts left are foreign-key checks from the bulk dev-data load.
- Alerts: p95 per route for recommendations (0.5 s), catalogue reads (0.3 s) and per-viewer reads (0.5 s).

## Rules for a new read route

1. Choose its class above and set the headers on the route (`@Header('Cache-Control', ...)`): `public`
   only when the answer is the same for everyone, `private` when it depends on the signed-in viewer.
2. Never query inside a loop: batch by id (`findMany` with `in`) or aggregate first and filter after.
3. Return a bounded page; list routes take a limit and a cursor.
4. Work that grows with the data (rebuilds, exports) belongs to a Temporal schedule or workflow, not a request.
5. Run `node scripts/time-routes.mjs` before and after; nothing may move into the "slow" list.
