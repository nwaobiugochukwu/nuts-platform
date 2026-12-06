# Master roadmap: the final plan

> **Naming note (history).** This document was written before Stage 5a of the event-driven migration. Its process names are historical: `queue-worker` is now `events`, `workflow-worker` is now `workflows`, and the `scheduler` process no longer exists (all cron jobs are Temporal Schedules run by `workflows`). Current names: [Processes and monitoring](../operations/processes-and-monitoring.md#naming).

Last updated: 2026-12-04 (section 0 is current; sections 1 to 7 are history). This is a living document. It is revised as each batch lands, and the status column in section 4 is the place to look for what is done.

**The rule behind every decision below: keep it simple and keep failures isolated.** Staging runs on Render as two services, as decided. Splitting into more services is a later step, recorded in section 6.

Related: [how the system works](how-it-works.md), [how production teams run services](how-production-teams-run-services.md), [platform reliability plan](platform-reliability-plan.md) (design), [NUTS House fulfillment and delivery plan](hub-fulfillment-and-delivery-plan.md) (the big operation's content), [Running and testing locally](../operations/local-development.md), [ADR 0004](adr/0004-operational-safety-and-environment-parity.md).

## 0. Where things stand (4 December 2026) and what remains

This section is the current truth. Where it disagrees with sections 1 to 7 below, this section wins; those sections are kept as history.

**Decisions since the table below was written**

- **NUTS runs only on the developer's machine.** Hosting is out of scope, so the whole "staging track" (S1 to S9), the Render decisions in section 1 and the hosted-monitoring items are dropped. `ops/render/` and `.github/workflows/deploy.yml` were deleted on 5 December 2026.
- **Fully event-driven** ([event-driven design](event-driven-design.md)): stages 1 to 6 are done (backbone, every domain moved onto it, cache invalidation, workflow triggers, schedules, process split, hardening). The processes are `api`, `events` and `workflows`; there is no scheduler.
- **Temporal is required** and carries every long-running process and the nine scheduled jobs, so the old "behind a flag, beside the old job for a week" steps in phase 8 no longer apply.
- **Testing comes after the build phases** (browser tests with Playwright, Cypress or Selenium; load tests with JMeter or k6), and **speed work is added** (phase O below).

**Done since the table below was written:** phases 1 to 5 and 8.1 to 8.3 (Temporal in the dev stack with the order-payment, refund, announcement, cart-recovery, account-deletion and payment-verification workflows and every schedule); phase 6.2, 6.4 and 6.6; the realistic development dataset (`scripts/dev-data`, about 1,900 products and 9,000 orders, self-verifying); the stage 6 hardening and page splits; the [resilience drills](../operations/runbooks/resilience-drills.md) (Temporal restart, worker restart and two copies of the consumers all passed on 4 December 2026).

### Remaining global phases

| ID | Item | Notes |
|---|---|---|
| 6.1 | Payments: initialising a payment, then the rest of `payments.service.ts` (689 lines) onto the transaction runner and split by use case | The charge confirmation and refunds are already done | **Done 5 Dec: `PaymentInitializationService` split out (689 to about 370 lines).**
| 6.5 follow-up | Keep splitting the services still over 1,000 lines: `products` (1,837), `users` (1,463), `cart` (1,258), `product-variants` (1,191), `order-checkout` (1,170), `categories` (1,097), `refresh-session` (1,093), `vendors` (1,041) | By use case, with the tests moved along | **Progress 5 Dec: `cart` (1,258 to about 900 lines: query shapes and response mapping to `cart/utils`) and `order-checkout` (1,170 to about 830: cart shape, stock-taking and shipping address to `orders/utils`) are under 1,000; the others wait until they are edited.**
| 6.7 follow-up | A "why am I seeing this" line per shelf item (the source is already in the response) and per-shelf measurement in the admin report | |
| 6.8 part 2 | Merge `product_views`, `search_queries` and `recommendation_events` into the one `shopper_activity` table | Optional: moves the biggest tables and every reader; only after measurement |
| 7.1 | Runbooks still missing: Redis down, RabbitMQ down, Brevo down, Paystack down, a bad migration | Dead letters, release and recovery, and the resilience drills exist | **Done 5 Dec: [Dependency outages](../operations/runbooks/dependency-outages.md) (Redis, RabbitMQ, Postgres, Brevo, Paystack, bad migration).**
| 7.2 | SLOs and alert tuning from the dashboard (latency, error rate, queue age) | Use the budgets in phase O | **Done 5 Dec: [Service level objectives](../operations/slos.md), 8 recording rules and 2 alerts in `ops/prometheus/slo.yml`.**
| 7.4 | Chaos checks, the rest: kill the api, RabbitMQ, Redis and Postgres during traffic | Temporal, the worker and a consumer copy are done | **Done 5 Dec: drills 4 to 7 (Redis, RabbitMQ, Postgres, api kill). Found and fixed: a Redis outage made every request wait 10 s (now 1.5 s cut-off), and a Postgres outage answered 400 or after 17 s (now 503 with Retry-After).**
| 7.5 | ~~Backup and restore drill~~ | **Done 5 December 2026:** `npm run db:restore-drill` dumps the live database, restores it into a scratch one and compares every table (48 tables, 222,101 rows matched). See [Backup and restore](../operations/runbooks/backup-and-restore.md) |
| 7.6 | Secrets inventory and rotation plan (including the Temporal key); PII and log redaction review | Retention and the audit trail are documented | **Done 5 Dec: [Secrets and personal data](../operations/secrets-and-pii.md); personal data added to log redaction with a test. Rotating the Temporal key is still yours.**
| 7.7 | API deprecation: remove the legacy route aliases on a published date | First find the aliases and who still calls them | **Done 5 Dec: audited the live API (233 operations, no duplicate or deprecated routes, no route takes a list of paths); an architecture rule now keeps it that way.**
| 7.8 | ADRs still missing: "local only", and "fully event-driven" as one record | ADRs 0001 to 0007 exist | **Done 5 Dec: ADR 0009 (local only) and ADR 0010 (fully event-driven).**
| 8.4 | Fulfillment on Temporal | Needs phase 9 |
| 9.1 to 9.4 | Delivery operation: deliveries and NUTS House, Lagos pricing and ETA, rider tracking, proof of delivery | The largest feature still to build ([delivery plan](hub-fulfillment-and-delivery-plan.md)) | **9.1 core built 5 Dec** (parcels, handovers, NUTS House console, vendor list, customer progress, lateness schedule); 9.2 to 9.4 remain. See the plan status line for what 9.1 still lacks.
| 10.1 | The font mismatch | **you**: needs your screenshot or the page name |
| 10.2 | Remaining backlog and any slow screens the metrics show | Feeds from phase O |
| 1.14 | Branch hygiene on GitHub (merged remote branches) | **you** |

### Phase O. API and speed optimization (added 4 December 2026)

You said the speed is not good enough. Measured on the development stack on 4 December 2026 (8 CPUs, 7.8 GB for WSL):

| What | Measured |
|---|---|
| API, warm, p50 of five | 14 to 40 ms on every endpoint tried |
| API, first call (cold) | `for-you` 190 ms (first ever 1.1 s), `search-discover` 190 ms, `related` 110 ms. (A first reading of 450 ms for `category-previews` came from calling it without its required `parentCategoryId`, which loaded every category at once; see O4 for what happened to that endpoint.) |
| Web, first request to a route (Next.js compiles it) | category page 7.4 s, login 2.8 s, home and product about 0.9 s |
| Web, warm | 0.15 to 0.4 s for most pages; the category page stays near 0.9 s |
| Memory | about 290 MB free of 7.8 GB: web 1.07 GB, workflows 1.05 GB, api 708 MB, events 706 MB |
| CPU | the web container showed 146% right after a burst of page requests, because it was compiling them; at rest it is under 1%. This was misread as idle CPU in the first version of this table |

So the API is fast once warm. What you feel is mostly the web dev server (compiling each route, and burning CPU and memory) and a few cold paths. Already in place and not on this list: response compression, and Cloudinary resizing and format conversion (`f_auto`, width limits).

| ID | Item |
|---|---|
| O1 | **Memory and CPU in Docker and WSL.** Find why the web container idles at 146% CPU (file watching over the bind mount is the first suspect); set a WSL memory limit and swap in `.wslconfig` that fits the machine; per-container limits and `--max-old-space-size`; check why `events` and `workflows` each hold about 1 GB |
| O2 | **Web dev speed.** Persist the Turbopack cache across restarts; a script that visits every route once after startup so the first click is not the slow one; a one-command "production build" mode (`next build` and `next start`) for judging real speed |
| O3 | **Server-rendered page waterfalls.** The category page takes about 0.9 s warm: run its data calls in parallel, cache them with revalidation, and stream the slow parts |
| O4 | **Cold API paths.** `for-you`, `search-discover` and `related` are the slowest first calls; warm the shelves for the demo accounts on startup; `EXPLAIN ANALYZE` the slowest queries on the realistic dataset; turn on `pg_stat_statements` and a slow-query log (over 100 ms) so the slowest queries are found by measurement |
| O5 | **The extra hop.** Every browser API call goes through the Next.js rewrite; measure what it costs and decide whether to keep it (it exists for same-origin cookies) |
| O6 | **HTTP caching.** `Cache-Control` and `ETag` on the public catalogue endpoints (`discover`, `categories`, `related`, category previews); tune React Query stale times; prefetch a product on hover |
| O7 | **Payload size.** Audit list endpoints for fields the cards never show; record bytes per response |
| O8 | **PostgreSQL for development.** `shared_buffers` is the 128 MB default; raise it and review indexes against the dataset |
| O9 | **Front-end weight.** Bundle analysis; lazy-load dialogs and heavy forms (the page splits make this easy); font loading |
| O10 | **Budgets, then a dashboard panel for each.** API cached reads 100 ms or less and cold reads 300 ms or less at p95; warm page TTFB 400 ms or less; first click on a route under 1 s |

### Phase T. Testing, after the build phases

| ID | Item |
|---|---|
| T1 | The manual browser checks still owed: push dialog in Brave (centered, default on), collapsible vouchers and reviews, subcategory infinite scroll, Grafana panels, a full order flow, and the pages split in stage 6 (admin and vendor discount, admin and vendor product, register, product detail, checkout) |
| T2 | End-to-end browser tests with one of Playwright, Cypress or Selenium (Playwright or Cypress recommended for Next.js). Journeys: register with OTP, login, browse and scroll a subcategory, product page with variants and vouchers, cart, checkout in Paystack test mode, order tracking, vendor product create and edit, admin discount create and edit. Login must get past the bot-detection middleware |
| T3 | Load tests with JMeter or k6 (k6 recommended: plain JavaScript in the repository). Scenarios: browse, search, "for you", checkout. Run against the O10 budgets, record the capacity limit (roadmap 7.3), and test at 2 million rows |
| T4 | The remaining chaos checks (7.4) as scripted drills beside the resilience drills |
| T5 | Accessibility checks (axe) on the main screens and a dependency vulnerability scan |

**Phase O status (5 December 2026)**

| ID | Status |
|---|---|
| O1 | **Done:** one compiler container instead of three (the stack is about 700 MB lighter; the compiler is capped at about 600 MB). **Yours:** a WSL memory and swap limit in `C:\Users\<you>\.wslconfig` fits the machine, and I did not change your Windows settings. Reading the earlier "146% CPU" as idle CPU was a mistake: it was compiling |
| O2 | **Done:** `npm run dev:warm` (also run by `npm run dev`) compiles every public page once: 40 s the first time, 7 s after, so first clicks take 0.2 to 0.9 s instead of 3 to 7 s |
| O3 | **Nothing to fix:** the category page already fetches in parallel, and its server calls are deduplicated and cached. What remains (about 0.9 s) is `next dev` rendering; judge it with a production build |
| O4 | **Done:** the public shelves are re-warmed every 90 seconds, including the first page of every sub-category. The separate `GET /products/category-previews` endpoint is **removed**: it only existed to batch the first page of each sub-category, and the category page now asks the ordinary `/discover` feed once per sub-category, in parallel (same filters, same cache, same cursors as the scroll that follows), so there is no extra API. **Left:** the "bought together" lookup (100 ms with 50 seed products) becomes a precomputed table when orders reach the millions |
| O5 | **Measured, keep:** the proxy adds 4 to 10 ms |
| O6 | **Done:** `discover`, the popular shelf and `related` send `Cache-Control: public, max-age=30, stale-while-revalidate=120` (categories already did). Product detail stays uncached because stock matters |
| O7 | **Measured, no change:** cards are about 900 bytes and responses are gzipped |
| O8 | **Done:** 256 MB buffers, SSD planner costs, `pg_stat_statements` and a 200 ms slow-query log (`npm run db:slow-queries`); the database shrank from 1,219 MB to 158 MB after a full vacuum, and unloading the dev dataset now vacuums |
| O9 | **Todo:** bundle analysis, lazy-loading dialogs, font loading |
| O10 | **Todo:** write the budgets into the dashboard |
| Also | Development cache lifetimes went from 15 seconds to 2 to 5 minutes (`npm run cache:flush` after loading data with SQL) |

### Phase A. API consolidation and optimization (added 5 December 2026)

The API has 243 operations (109 of them GET, 62 public). Several do the same job as another, some were never cached, and some are called from the wrong place in the browser. Evidence found on 5 December 2026:

| ID | Finding | What to do |
|---|---|---|
| A1 | **Two deals endpoints.** `GET /public/discounts/:productId/available-product-deals-and-vouchers` (product page) and `POST /public/discounts/best-value-deal` (cards, batched) run the same ranking code (`pickBestDeal`), and the best deal is just the top of the voucher list | One endpoint that takes one or many product ids and returns, per product, the best deal, the one nearest to unlocking and (only when asked, `include=vouchers`) the full list. The product page asks for one id; cards ask for many. The other two are removed in the same change as the web callers (the web app is the only client, so no deprecation period is needed) |
| A2 | **Categories fetched from the wrong place.** The pages `account`, `wallet`, `order`, `order/[id]`, `order-success`, `review`, `vouchers` and `checkout` render the shared navigation without being given the categories, and every `loading.tsx` passes an empty list, so on each full page load of those screens (a refresh or a typed address; after that the browser keeps the tree in memory) the browser calls `GET /categories` for the full tree, while the server already has it. `GET /categories/search` is also called from the product catalogue for text the tree could filter itself | The storefront layout loads the tree once on the server and gives it to the navigation, so no page passes it and no page fetches it. Remove the endpoints the tree already answers (`/categories/roots`, `/categories/path/:path`, `/categories/:slug`, `/:idOrSlug/children`, `/:idOrSlug/breadcrumbs`) after moving callers to the tree, and filter category suggestions in the browser from the tree |
| A3 | **Five product list and search routes**: `GET /products`, `POST /products/query`, `GET /discover`, `GET /search`, `POST /search/query` | One listing route (`/discover`, already cursor based and cached) and one search route; move the callers and remove the rest |
| A4 | **Overlapping shelves**: `GET /recommendations/discover` and `GET /products/trending` are both "popular"; the home page loads `for-you`, `stores`, `following`, `recently-viewed`, `good-place-to-start`, `search-discover` as separate requests | Count the calls per page, merge the shelves that always load together, and drop the duplicate popular route |
| A5 | **Endpoints left out of caching.** Only some of the 109 GET routes cache their result | Time every GET route from the OpenAPI document (cold and warm, with a customer, vendor and admin session), list the slow and the uncached, and add Redis caching with invalidation by event plus `Cache-Control` where the answer is the same for everyone. Keep the timing script (`npm run smoke:timing`) so it can be re-run |
| A6 | **Calls made in the wrong place on the client** (categories is the clearest case) | Record the requests each screen makes in a real browser, remove duplicates and requests that only repeat server data, prefetch on hover, and share one query key per resource |
| A7 | **Express versus Fastify.** NestJS is a framework that runs on an HTTP adapter: Express by default, or Fastify with `@nestjs/platform-fastify`. There is no separate built-in server. Fastify is usually quicker on trivial requests, but here the time is spent in the database and cache, and a warm cached read takes 10 to 20 ms in total. The code uses Express directly in `main.ts` (raw body for the payment webhook, `helmet`, `compression`, `cookie-parser`, `trust proxy`) and `multer` for uploads | A one-day spike on a branch: run the same endpoints on both adapters with the rate limiter off and compare requests per second and p95. Switch only if the gain is worth porting those pieces; if you have the article you read, send it and I will check its claim against this code |
| A8 | **Cold paths**: `for-you` and `search-discover` (about 190 ms cold), `related`, and the "bought together" lookup (100 ms with 50 seed products) | Precompute co-purchases from events into a table; warm the shelves for the demo accounts |
| A9 | Bundle analysis, lazy-loaded dialogs, font loading (was O9) and the speed budgets on the dashboard (was O10) | As before |

**Phase A status (5 December 2026)**

| ID | Status |
|---|---|
| A1 | **Done.** `GET /public/discounts/product-deals?productIds=a,b,c[&include=vouchers]` replaces both deals routes. One cache entry per product (`discounts:deal:v6:<id>`) serves every caller and every customer; the viewer-specific rules are applied after it. Cards ask for up to 100 ids (best offer only), the product page for one id with `include=vouchers`. `best-value-deal` and `available-product-deals-and-vouchers` are removed from the API and the web app |
| A2 | **Done.** The storefront layout loads the category tree once and provides it to the navigation, so the eight screens that used to fetch it in the browser no longer do. The public category API is now one route, `GET /categories`: `roots`, `search`, `path`, `:slug`, `children` and `breadcrumbs` are removed (none had a caller except a fallback and the search suggestions, which are now matched in the browser from the tree) |
| A3 | **Done, narrower than first written.** Removed the three routes with no caller (`POST /products/query`, `GET /search`, `POST /search/query`) and their DTOs. Kept `GET /products` (ranked, page-numbered results for the search page), `GET /discover` (newest-first cursor feed) and `GET /products/trending`, because they behave differently. Moving search to cursor paging would give up relevance ranking: a decision for you |
| A4 | **Partly done.** Removed `GET /recommendations/discover` (no caller; `/products/trending` is the popular shelf). Merging the home shelves needs the real request count per screen from a browser, which I cannot take from here |
| A5 | **Done.** `npm run smoke:timing` times every GET route. Result: no route is slow when warm any more (it was `vendors/analytics`, 331 ms). Fixed: **all seven analytics caches were never hit** (their keys contained the current millisecond), now one shared `rangeCacheKey` rounds the range to the minute and the vendor dashboard reads in about 40 ms instead of 330 ms; the featured stores were not cached at all and now are; public cache headers on trending, stores (list, page, products, featured) and product pages. Public routes with no `Cache-Control` went from 13 to 6, all deliberate |
| A6 | **Needs a browser.** Recording the requests each screen makes (to find duplicates and server-data repeats) cannot be done without one; categories was the clearest case and is fixed (A2) |
| A7 | **Closed: you decided to stay on Express (no Fastify).** The measurements: Measured on 5 December 2026 with the same Nest app, helmet, gzip and cookie middleware on each adapter: Fastify handled about 2x the requests per second on a trivial reply and about 25 to 35% more on a realistic 11 KB response (683 to 895 and 642 to 873 requests per second on a cached shelf; 744 to 919 and 680 to 813 with an 8 ms database wait), a difference of roughly 0.3 ms per request. Porting is the cost: 34 files import Express types directly, and the CSRF, bot-detection, cookie-auth, payment-webhook (raw body and IP check), upload and live-notification code all depend on it. Not to be revisited unless you reopen it |
| A8 | **Partly done.** The "bought together" lookup behind `related` and `for-you` filtered availability inside the aggregation (about 75 ms); it now aggregates first and relies on the availability check the candidate query already does (about 20 ms), which took a cold `related` call for the busiest product from about 360 ms to about 200 ms. A stale-while-revalidate cache for the personalised feeds was **not** added: invalidation clears only the primary cache key, so a stale copy could bring back a product the shopper just dismissed. The remaining step, a precomputed co-purchase table kept up to date by events (a migration and a consumer), is worth it when orders reach the millions |
| A9 | **Not done: it needs a production build to measure.** What is known without one: the web app has no lazy-loaded components (0 uses of `next/dynamic`), 185 of its 225 components are client components, and its dependencies are few and small (no charting library). Run `next experimental-analyze` on a machine with about 3 GB free (the dev stack leaves about 0.6 GB) and lazy-load whatever it flags; do not guess |

### Phase B. Page speed, loading states and how offers are shown (added 5 December 2026)

**Why the product page feels slow (found in the code, not guessed).** The server answers quickly (campaigns 30 to 55 ms; related 16 to 30 ms warm, 200 to 450 ms cold). The 2.6 s is a chain of waits in the browser:

1. The page is rendered on the server with the product and its reviews only. The related products, this product's deals and the discount campaigns are all fetched in the browser after the page has loaded.
2. The campaigns request waits for the sign-in state to be restored before it starts. Only the home page hands the browser its campaigns up front; every other page asks for them again.
3. The related request must finish before the product cards exist, and then the cards ask for their deals. The deals request is held back on purpose for 400 ms (up to 1.5 s) to collect more ids, even when only one batch will ever be asked for.
4. `next dev` compiles each page the first time and renders without optimisation, which adds more on a first visit.

So the order of events is: render, load scripts, restore sign-in, fetch campaigns, fetch related, wait 400 ms, fetch deals. Each step is short; together they are not.

**Design rules for how data is fetched and drawn (every screen follows them)**

1. **Server first.** A screen's data is loaded on the server, in parallel, from the caches, and the page arrives complete. The browser fetches only what is personal and live, or what follows a click.
2. **No wrong first picture.** If the interface depends on a fact (does this customer have a saved address? is this offer still active?), that fact is loaded before the interface that depends on it is drawn. No "empty form, then switch", no totals that change after paint.
3. **No waterfalls.** Nothing waits for something it does not need (campaigns do not wait for sign-in; a card's deal does not wait 400 ms to start). A screen's request chain is at most two deep.
4. **One owner per piece of data per screen.** Server data is handed to the browser as its starting data (no refetch on mount), one query key per resource, no duplicate requests for the same thing.
5. **One round trip for things that belong together.** Batch without delay, or return them in the same response (a card with its deal), never one request per row.
6. **Skeletons with reserved space.** Every region that loads shows a skeleton of its final size; nothing moves when data arrives; stale data stays on screen while it refreshes; user actions update the screen at once and are confirmed after.
7. **Four cache layers, each with a reason.** Browser (public routes, short, with stale-while-revalidate), the Next.js data cache (revalidated by tags tied to events), Redis (cache-aside, cleared by events, protected against a stampede), the database (indexed, no per-row queries). Every GET route is classified as public, personal or live, and has a latency budget for its class.
8. **Actions return the new state** so the browser does not have to ask again, carry an idempotency key, and clear exactly what they changed.
9. **Heavy work is off the request path**: in a consumer or a Temporal job, with the request answering quickly.
10. **Measured and enforced.** Per-route p95 and the browser's own timings are charted, budgets fail a check when exceeded, and an alert fires before a customer notices.

| ID | Item | Why it comes here |
|---|---|---|
| B0 | **Measure in the browser you use.** Report the real page timings (largest contentful paint, layout shift, interaction delay, from the browser's own measurements) to a small local endpoint and chart them by page in Grafana | I cannot open a browser from here; this lets your own browsing produce the numbers, and every later item is judged against them. Set the budgets (for example largest paint under 2.5 s on a production build) | **Status: Done 5 Dec: web vitals reach Prometheus, Grafana row by route.**
| B1 | **Stop holding the deals request back.** Send the first request at once (or within one frame) and only batch what arrives together; keep the per-product cache | The cheapest and largest single saving on every shelf: 400 ms or more for nothing | **Status: Done.**
| B1b | **Offers on screen: one rendering contract.** Deals are fetched in seven places today: the trending carousel, "good place to start", the catalogue and search results, the category shelves (twice), the store page and the related shelf (one batched request each), and the product page's voucher panel (one request with every offer). They are drawn by two card components and the voucher panel. The search drawer and the cart lines do not ask for deals at all, so one product can carry a discount tag on one screen and none on another. Write down where deals are fetched, what each surface must show (best offer and price, "add ₦X to unlock", the full list, "Used"), the single data shape, who loads it (the server first, the browser only as a fallback) and the reserved space for the tag, then apply it to the surfaces that miss it | Settles what B1, B4 and B5 build on | **Status: Done 5 Dec: contract in offers-rendering.md; compact rows (search drawer, cart lines) deliberately show prices, not offers.**
| B2 | **Campaigns come with the page.** Load them in the storefront layout on the server (like the categories), pass them to the ticker as its starting data, show the safe subset at once for a signed-in viewer and personalise when the sign-in state is known, and do not wait for sign-in to start the request | Removes a whole round trip and the late "pop-in" from every page except home | **Status: Done.**
| B3 | **Used coupons show only while their campaign is active.** Today the server lists only active, in-date offers, but the list is cached for up to 3 minutes and the "Used" tag is applied from the viewer's history; filter by activity and expiry when the answer is read, cap the cache lifetime at the nearest expiry, hide a used coupon whose campaign has ended, and test it. I need the page where you saw one that should not show | A correctness rule about what customers are told: cheap and specific | **Status: Done.**
| B4 | **The product page is built on the server in one go.** Fetch the product, reviews, related products, this product's deals (with every offer) and the deals for the related cards in parallel on the server, from the caches, and hand them to the browser as its starting data. Related products stay cached for everyone (keyed by product, cleared by product events) | The big one: after B1 to B3 the browser has nothing left to wait for, and the page paints complete. Uses the single deals route from A1 Build it **server-first**: the page and its data are server components, and only the interactive parts (add to cart, variant picker, wishlist, gallery) are client components, so far less script ships (185 of 225 components are client components today). Lazy-load the overlays that stay closed until clicked (search drawer, cart drawer, push dialog, voucher dialogs, image zoom) | **Status: Done (related shelf streamed).**
| C1 | **Checkout is built on the server.** Load the cart, the default address and the saved addresses, and the applied and automatic offers in parallel on the server (the session cookie is forwarded; the helper for it exists) and hand them to the page as its starting data. The address section is not drawn until the default-address question is answered, so there is no empty form that switches later; it shows a skeleton of its own size, then the default address already selected | You pointed at the flash: the page decides the address UI before the address has loaded (`hasDefaultAddress` is false until the profile arrives) | **Status: Done 5 Dec: the page loads cart, account and automatic offers on the server in parallel; `loading.tsx` matches the grid.**
| C2 | **A better address design.** A radio list of saved addresses (default pre-selected) and one clear "Deliver somewhere else" choice that opens the form, and "save as default" offered only when it makes sense; never a form that is replaced by a card after load | The same fix as a design, not a patch | **Status: Done 5 Dec: radio list (saved address in full, or "Deliver somewhere else"); saved addresses beyond the default wait for a saved-address list in the account.**
| C3 | **Totals are final at first paint.** The server returns the cart with its discounts already applied (the same call that `discount-preview` makes, run once during the page load), so the amount to pay never changes after the page appears. Afterwards the browser re-checks only when something changes (a cart or voucher edit), cancels an out-of-date check, and shows a skeleton on the discount line only | `discount-preview` takes 40 to 60 ms on the server. What you wait for is the chain before it (sign-in restore, cart, profile, a 300 ms timer) and the totals that move afterwards | **Status: Done for automatic offers 5 Dec; a held voucher still prices after load (amounts are never stored in the browser), shown as syncing.**
| C4 | **"Apply code" is one call, not three.** Today it previews the code, then claims it, then the sync re-previews. One request validates, claims and returns the new totals | Two of the three round trips disappear and the price updates once | **Status: Done 5 Dec: applying a code is one claim (the server validates and holds it) plus the one cart price that follows.**
| B5 | **Loading states everywhere, with reserved space.** 19 of the 25 storefront routes have no loading screen (cart, discover, category, checkout, wishlist, orders, order detail, wallet, vouchers, reviews, notifications and the account screens); the voucher panel, the trending carousel and the "good place to start" shelf show nothing while they load and then push the page down. Add one shared set of skeletons (product card grid, list rows, form, panel) with fixed sizes so nothing moves when data arrives, give every route a `loading.tsx`, and add a check so a new route cannot be added without one | Skeletons are only worth designing once B1 to B4 have changed what is actually slow | **Status: Done 5 Dec: shared `PageSkeleton`, a `loading.tsx` on all 25 storefront routes, skeletons for the voucher dock and "good place to start", and an architecture rule that fails a storefront route without one.**
| B6 | **Related products when moving from one product to another.** Reproduce the overlapping skeleton, then fix it so the shelf is keyed to the product (no old cards under a new skeleton), the route loading screen and the shelf's own loading state never show together, and the space is reserved. I need the steps you take when it happens (which pages, how you navigate) | Needs the shelf and the loading screens settled first (B4, B5) | **Status: fix in (5 Dec): the streamed shelf is keyed by product, so moving between products shows one fresh skeleton, never the old shelf under the new product. Needs your browser check; send the exact steps if it still overlaps.**
| B7 | **API pass, part 1: classify and budget.** Time the routes the first pass could not (vendor and admin dashboards, with a demo admin) and the actions that matter (add to cart, apply a code, checkout, sign-in, order status), classify every GET route as public, personal or live, set a latency budget per class, and let `npm run smoke:timing --budget` fail when one is exceeded | Turns the one-off sweep into a rule | **Status: first pass done 5 Dec (budgets and findings in api-latency-budgets.md; cache headers on the product list and campaigns). N+1 audit clean and p95 alerts for the three read classes added; rate-limit review and the payload audit of the vendor and admin screens remain.**
| B7b | **API pass, part 2: queries.** Find per-row queries (a loop that awaits a query inside it) by scanning the services, read the worst queries from `pg_stat_statements` with `EXPLAIN ANALYZE`, and review indexes against the realistic data | The speed that no cache can give back |
| B7c | **API pass, part 3: payloads and lists.** Return only the fields a screen draws, put cursor paging on every list that can grow, set a response-size budget, add `ETag` and conditional requests to the large responses | Less to build, send and parse |
| B7d | **API pass, part 4: cache correctness.** List every cache key, its lifetime and which event clears it, and add a test that every write which changes shown data clears the keys it affects; add a short cache for "not found" answers and keep the stampede protection | A cache nobody can reason about is a bug waiting to happen |
| B7e | **API pass, part 5: heavy work off the request.** Find requests that do heavy work before answering (the data export is 146 KB, the analytics reads) and move them to a consumer or job, returning a status | Keeps the slowest request from setting the page's speed |
| B7f | **API pass, part 6: limits.** Review the database pool and the rate limits per route class: in the earlier load test the limiter began refusing requests at about 50 a second, and a busy page makes many calls | The limits should protect the system without refusing a normal page |
| B7g | **API pass, part 7: watching.** A per-route p95 histogram, charts by route group, and an alert per group (this carries the SLOs in 7.2) | You find out before a customer does |
| B8 | **Make navigation feel instant.** Prefetch a product's page and data when its card scrolls into view or is hovered | A last polish once the page itself is fast | **Status: Done 5 Dec: `AppLink` prefetches on hover, focus or touch (not on scroll-into-view, which would fetch a whole shelf); it only acts in a production build.**
| B9 | **Check it with real numbers.** Compare the browser timings from B0 with the budgets on a production build, and record the result | Closes the phase with evidence |
| B10 | **"Bought together" as a precomputed table.** `product_affinity(product_id, other_product_id, score)` keeping the top ~50 per product, rebuilt hourly or nightly by a Temporal Schedule from delivered orders with one set-based query; the score fades with age and is normalised so a best-seller does not dominate. `related`, the for-you feed and later cart cross-sell become one indexed read. A batch rebuild cannot double-count or drift, and needs no consumer | The fix for the slowest cold read (`related`, `for-you`); a migration, one schedule, one query and tests | **Status: Done 5 Dec: `product_affinity` table, hourly schedule `job:product-affinity-rebuild`; related and for-you read it.**

### Everything that remains, in order (final list, 5 December 2026)

**Now (small, before more code)**
1. Commit and push the 64 waiting files (Phase A, the backup drill, the Grafana panels, the docs).
2. Delete `ops/render/` and `.github/workflows/deploy.yml` (read `deploy.yml` first so no push can trigger a deploy). The README live link stays until you take the Render service down.
3. You run the browser checklist (about 30 minutes): the push dialog in Brave; collapsible vouchers and reviews; sub-category infinite scroll; the new Grafana panels; one full order through checkout; and the seven pages I split (admin and vendor discount, admin and vendor product, register, product detail, checkout). I will write the checklist.
4. Three small production habits: an ADR "stay on Express", a p95 latency alert for `related` and `for-you`, and a bundle-size budget script (run it when about 3 GB is free).

**Phase B: page speed, loading states and offers** (table above)
5. **Phase B, in this order:** B0 measure in your browser; B1 deals request without the wait; B1b the offers rendering contract; B2 campaigns with the page; B3 used coupons only while active; B4 the product page built server-first with lazy-loaded overlays; **C1 to C4 checkout (server-loaded, a better address design, final totals at first paint, one-call apply code)**; B5 loading states everywhere; B6 related products between products; **B7 to B7g the thorough API pass**; B8 prefetch; B9 verify against the budgets; B10 the "bought together" table.

**Phase 6: money code**
6. 6.1 payments initialisation and the rest of `payments.service.ts`.
7. 6.5 split `order-checkout` and `cart` (delivery pricing will touch them); the other six large services only when you are editing them.
8. 6.7 the "why am I seeing this" line and per-shelf measurement.

**Phase 7: readiness**
9. 7.6 secrets inventory, rotation plan (including the Temporal key), PII and log-redaction review.
10. 7.1 runbooks: Redis, RabbitMQ, Brevo, Paystack, a bad migration.
11. 7.8 the written records: "local only", "fully event-driven", "stay on Express", and the designs for the activity log and the affinity table.
12. ~~7.9 shared retry queues~~ **Done 5 December 2026:** three delay exchanges and three shared queues instead of 96 (130 queues became 37), proved with a live probe.
13. 7.4 chaos checks, the rest: kill the API, RabbitMQ, Redis and Postgres under traffic.
14. 7.2 SLOs and alert tuning, from the Phase B and B7 budgets.
15. 7.7 re-audit the legacy route aliases that are left.

**Before the delivery work**
16. The shopper activity log: one append-only `shopper_activity` table partitioned by month (retention by dropping partitions), with small derived tables for the hot reads (recent views, view counts); moved over by writing to both, backfilling, switching the readers behind one repository, then dropping the three old tables. Rider tracking (9.3) reuses the same partitioned pattern.

**Delivery operation (the large feature)**
17. 8.4 fulfillment on Temporal together with 9.1 deliveries and NUTS House; then 9.2 Lagos pricing and ETA; 9.3 rider tracking; 9.4 proof of delivery.

**Testing (after the build phases, as you decided)**
18. Browser end-to-end tests (Playwright or Cypress), starting with checkout, sign-in and orders, then the delivery flow. Playwright also records the requests each screen makes, which closes A6 and the home-shelf merge (A4).
19. Load tests (k6) against the budgets, with the capacity limit recorded (7.3); the remaining chaos drills as scripts; accessibility and dependency scans; the bundle budget (A9) on a machine with free memory.

**Last**
20. Phase 10: the font mismatch (needs your screenshot) and the backlog.

**Closed:** Fastify (you decided to stay on Express). Search keeps ranked, page-numbered results. The Cloudinary `/seed/` folder is not renamed.

**Yours to do, not mine:** a WSL memory limit in `.wslconfig`; taking the Render service down in its dashboard; rotating the Temporal key; the black soap image; the old agent worktrees; branch cleanup on GitHub (1.14).

### Decisions only you can make

Listed under "Yours to do, not mine" and "Closed" above.

## 1. Final decisions

| Area | Decision | Why |
|---|---|---|
| Programs | **Staging today: one Render service for the backend running everything as one process (`PM2_APP=all`), plus one for web.** The target is api, queue-worker and scheduler as three separate processes (`PM2_APP=api,worker,jobs`), then each as its own service. | Measured on 2026-11-26: the three processes need about 980 MB together (api about 390 MB, worker about 400 MB, jobs starting at 120 MB). The free 512 MB instance cannot hold them, and Render kept restarting it. Three processes need an instance of about 1 to 2 GB; until then staging stays on `all`. |
| One image | One image per commit, started in different roles (`PM2_APP`); the Temporal worker has its own image because its native library needs a different base. | Build once, run the same thing everywhere. |
| Supervisor | PM2 stays inside each container in every environment. | Same restart behaviour in development and on the platform. |
| Environments | Development and staging only until launch. | There is no production yet. |
| Local development | **Docker Compose** is the main way (`npm run dev`): one container per program, started in health order, a log view and a restart per service. The no-Docker launcher stays as `npm run dev:local`. | It is the most common practice and the closest to staging. |
| Hosting | **Render.** The backend must be an always-on paid instance for the queue-worker and scheduler to be reliable (free services sleep after 15 minutes without traffic). Exactly one copy must run, because jobs must never run twice. | Free web services sleep and Render's free plan does not include background workers. |
| Data | Managed Postgres (Supabase), Redis (Redis Cloud), hosted RabbitMQ, Temporal Cloud for staging and production. | Teams do not run their own data stores at this size. |
| Observability | Metrics, dashboard and alerts locally; Grafana Cloud on staging; an uptime monitor; Sentry alerts. | Silent failure is the worst failure. |

**Open decisions:** which paid Render instance size runs the backend (needed for the three-process layout); whether to retire the no-Docker launcher and VS Code tasks once Compose has been used for a while.

## 2. How the application runs

| Program | What it does | Runs as |
|---|---|---|
| **web** | The storefront, vendor and admin screens (Next.js) | its own service |
| **api** | Answers requests: data for pages, checkout, login | its own service |
| **queue-worker** | Emails, notifications, analytics, stock updates, audit writing | its own service |
| **scheduler** | Scheduled jobs. Exactly one copy | its own service |
| workflow-worker | Long-running workflows (Temporal is required) | its own service, own image |

Plus PostgreSQL, Redis, RabbitMQ (and Temporal). All environments run the same programs from the same code and differ only in configuration. The one-process setting (`PM2_APP=all`, the current default) exists only as an emergency rollback; staging services set `PM2_APP` explicitly.

## 3. What is in the push you are about to make (Batch 0)

Everything on `feat/release1-hardening`:

- Platform foundation: transaction runner, PM2 roles, metrics, alerts and dashboard, asynchronous audit pipeline (60 endpoints declare `@Audit`), Temporal foundation, request ids, the dead-letter queue tool.
- Per-program ports and env examples, the Redis connection budget, the Render guide and template, local Prometheus and Grafana.
- Local development: `npm run dev` runs everything in Docker Compose, one container per program, started in health order (data services, api, queue-worker, scheduler, web), with one log command per service (`npm run dev:logs:api` and so on). The ordered no-Docker launcher remains as `npm run dev:local`, with a VS Code task per service.
- Fixes: the "Not interested" save failed because the database rule did not allow that event type (new migration); the discount tags on cards no longer vanish when a product is dismissed.
- Docs: how it works, ADR 0004, how production teams run services, this roadmap.

Not verified: the VS Code tabs and the full Docker dev profile. Nothing in this batch changes behaviour on staging beyond the migration and the audit pipeline.

## 4. The final list

Status key: **done**, **todo**, **you** (an action only you can take), **decide** (a decision is needed). IDs in brackets point to the [audit](event-driven-and-resilience-audit.md): E event-driven, R resilience, L layout, H health sweep.

### Why this order

1. **Safety net first** (phases 1 and 2): fix security, align the database with the schema, and add tests and CI gates, so every later change is checked.
2. **Move files before changing behaviour** (phase 3): a mechanical move that touches about 240 files conflicts with every other change. Doing it early means all later work lands in its final place. This swaps the order I gave you earlier (layout used to come after messaging).
9. **Make messaging reliable before putting more on it** (phases 4 and 5): moving work onto queues that drop a message after one failure would make things worse.
10. **Money code after the event backbone** (phase 6): payments, wallets and orders are converted once, onto the final event model.
11. **Temporal and delivery last** (phases 8 to 10): they rebuild payment, refund and delivery logic and need a proven foundation.
12. **Staging is paused** until development is healthy; its steps are in the staging track and can resume at any point you choose.

### Phase 0. Done

| ID | Item | Status |
|---|---|---|
| 0.1 | Foundation: transaction runner, PM2 roles, metrics, alerts and dashboard, async audit pipeline, Temporal foundation, request ids, dead-letter tool | done |
| 0.2 | Local parity: `npm run dev` on Docker Compose in health order, a log command per service, local Prometheus and Grafana, ordered no-Docker launcher | done |
| 0.3 | #155 to #161 and the release branch merged into `development`; `development` merged into `staging` (#164) | done |
| 0.4 | Fixes: "Not interested" constraint, card discount tags, push-service warning, Compose RabbitMQ conflict, metrics ports | done |
| 0.5 | Audits and plan written (this document, the audit) | done, **uncommitted** |

### Phase 1. Development health (security and correctness)

| ID | Item | Status |
|---|---|---|
| 1.1 | Upgrade vulnerable dependencies until `npm audit --omit=dev` shows no critical or high: Next.js, express chain (`proxy-addr`, `body-parser`), `multer` and `@nestjs/platform-express`, `compression`, `nanoid`, `sharp`, `postcss`, `prisma` [H1] | done |
| 1.2 | Remove unused direct dependencies: `zod`, `@sentry/node`, `@temporalio/activity`, `@temporalio/common`; remove the dead `BULLMQ_PREFIX` config [H8] | done |
| 1.3 | CI: fail on high or critical advisories; Dependabot (weekly, grouped); local secret scan before commit | done |
| 1.4 | Pin Node: `.nvmrc` and `engines` (Docker and CI already use 22) | done |
| 1.5 | One corrective migration: drop the `CREATOR` role value, create the two missing indexes, rename the legacy `creators_*` indexes and the foreign key, remove the duplicate search indexes, and declare the trigram indexes as raw-SQL-managed so a future `migrate dev` cannot drop them [H2] | done |
| 1.6 | CI check that the migrations and `schema.prisma` produce no drift (with the trigram list allowed) | done |
| 1.7 | Scope the `QueueWithoutConsumers` alert so it ignores `q.nuts.workflows` while Temporal is off [H3] | done |
| 1.8 | Warm the caches on start (campaigns, discover, category previews, categories) [H4] | done |
| 1.9 | Paystack IP filter: use the proxy-aware `req.ip`, not the client header; keep the HMAC check as the real protection [H6] | done |
| 1.10 | Process-level `unhandledRejection` and `uncaughtException` handlers in api, queue-worker, scheduler (log, report to Sentry, flush, exit) [H7] | done |
| 1.11 | Fix the root README quickstart (storefront is 5173; the new `npm run dev`); prune and group the ~60 root scripts [H9] | done |
| 1.12 | The lint warning in `request-context.ts`; the hard-coded `poolMax: 0` in the startup log (log the real `DB_CONNECTION_LIMIT`) [H11] | done |
| 1.13 | Timing breakdown in the slow-request log; investigate `auth/refresh` (bcrypt on 4 threads, `UV_THREADPOOL_SIZE`) and the `for-you` feed with a signed-in session [H10] | done (the breakdown is live; `auth/refresh` uses HMAC, bcrypt only for legacy hashes, so read its real database time from `Server-Timing`) |
| 1.14 | Branch hygiene: delete the 65 remote branches already merged into `development` and the old `feat/release1-hardening`; document the branch protection and required checks | **you**: the list of 65 merged branches is ready to delete on your word |
| 1.15 | Add `nuts_*` metric for each circuit breaker and an alert when one is open (also in phase 4) | moved to 4.8 |

**Result (2026-11-27):** `npm audit` for production dependencies went from 33 findings (2 critical, 15 high) to 10 moderate in build-time tooling; the migrated database and `schema.prisma` agree (checked on an empty database built from all 43 migrations); CI now fails on high advisories and on drift; 580 API tests, lint, type-checks, the architecture check and a production web build pass. Not committed to the remote yet (branch `chore/phase1-dev-health`).

### Phase 2. Tests where there are none, and quality gates

| ID | Item | Status |
|---|---|---|
| 2.1 | Referral service (money) [H5] | done (28 tests) |
| 2.2 | All consumers: email, inventory, analytics, notifications, vendor-follow, audit, workflow-start (success, failure, redelivery) | done (all 7 consumers; two known defects pinned as failing tests) |
| 2.3 | The 11 cron jobs without tests, starting with unpaid orders, abandoned carts and vendor summary | done (all 12 jobs and the shared lock; one known defect pinned) |
| 2.4 | Outbox relay under failure: broker down, publish rejected, crash between publish and settle, two relays at once | done except two relays at once, which needs a real database |
| 2.5 | End-to-end money flow test: checkout, pay, webhook, ship, deliver, earnings, refund | done (the existing suite repaired and now run in CI) |
| 2.6 | Smoke test that every route in the OpenAPI document answers without a 5xx (the sweep I ran by hand) | done (`npm run smoke:routes`, usable after a deploy) |
| 2.7 | Coverage thresholds in CI, set at today's level and raised over time | done (CI runs `test:api:ci`: global floors 42/30/30/42 and higher floors on the covered areas; baseline in the audit) |

**Done when:** every consumer, cron and money service has tests, and CI enforces them.

### Phase 3. Code layout to the production standard (audit section 6)

| ID | Item | Status |
|---|---|---|
| 3.1 | One alias scheme (`@api/*`); delete the unused families and the legacy aliases [L3] | done (every import is `@api/common|infrastructure|modules/<dir>`; one `@api/*` mapping in tsconfig, runtime config and Jest) |
| 3.2 | Rename `infrastructure` into `database`, `cache`, `messaging`, `mail`, `storage`, `observability`, `resilience`, `workflows`; `configuration` becomes `config` [L1, L6, L8] | done in two parts: `database`, `cache`, `messaging/{rabbitmq,outbox}`, `storage`, `observability/{metrics,health}`, `resilience`, `workflows` and `config` exist and the cache warm-up moved to `bootstrap/`; `request-context` and `events` move with step 4 (audit), because `common` still depends on them |
| 3.3 | Consumers into their domains (analytics, products, notifications); audit into one module [L1, L2] | done: analytics, products and notifications consumers live in their modules; `modules/audit` holds the audit service, writer, consumer, interceptor, decorator and utilities; the event catalog moved to `infrastructure/messaging/events`; `common/request-context` stays in `common` by design |
| 3.4 | Auth owns customer, vendor and admin authentication, tokens, account lock and the single cookie module; `modules/admin` split into announcements, platform and staff [L4, L9, L10] | done: `admin` is split into `staff`, `platform` and `announcements`; vendor sign-in (service, spec, controller) moved from `vendors` into `auth`; the re-export shim module is gone; platform-config type and cache key are defined once in `common`; token and account-lock services stay in `security` by decision (recorded in the audit); route set verified identical (269 before and after) |
| 3.5 | One module layout (`controllers/ services/ dto/ consumers/ events/ jobs/`), plural and singular rule, shared types in one place [L4, L5, L6] | done: every module file sits in the folder for its kind (`services/`, `controllers/`, `dto/`, `jobs/`, `consumers/`, `types/`, `utils/`); sub-feature folders (`otp`, `sessions`, `admin`, `tracking`, `preferences`, `push`) are flattened into `services/`; `referral.module` and `wishlist.module` now match their folders; discount helpers are `utils/*.util.ts` |
| 3.6 | File kinds fixed: `cron` to `job`, `type` to `types`, `response` to `dto`, no file without a kind [L11] | done: `cron` is `job` (12 files, 12 classes), `type` and `interface` are `types`, `response` is `dto`, `constant` is `constants`, `shared` is `util`; `TransactionRunner` is `TransactionRunnerService`; request-context, process-role, event files and helpers got a kind; `src/types` and `common/interfaces` merged into `common/types` |
| 3.7 | Architecture check enforces layers, deep imports, file and class names, consumer location | done: new rule api:6 in `scripts/check-architecture.mjs` (rules and tests in `scripts/architecture-layout-rules.*`) checks file kinds, kebab-case, class-to-file names, module folders, consumer location and the removed aliases; rule api:1 now has no exceptions; rule api:2 also covers consumers and listeners; the script tests run in CI |
| 3.8 | Database naming: **decision recorded** (my recommendation: keep existing columns, snake_case for every new table and column, written as an ADR) [L12] | done: [ADR 0005](adr/0005-code-layout-naming-and-database-naming.md): keep existing database columns, snake_case for every new table and column |

**Done when:** the architecture check passes with the new rules and no behaviour changed (all tests green, the Docker image builds, the stack starts).

**Result (2026-11-27):** the layout is applied and enforced. `infrastructure` is grouped by purpose, consumers live in their domains, audit is one module, auth owns all three sign-ins, `admin` is split into `staff`, `platform` and `announcements`, every module has the standard folders and every file a kind, `@api/*` is the only alias, and the architecture check fails on any drift. The built API exposes the same 269 routes before and after every step.

### Phase 3A. Isolation and scale audit (added before phase 4)

Read-only audit of fault isolation, independent scaling, database connections, messaging, Temporal, observability, deployment and capacity. Result: [isolation-and-scale-audit.md](isolation-and-scale-audit.md) (findings I1 to I16, capacity formulas, fault-injection design). No code was changed.

| # | What | Status |
|---|---|---|
| 3A.1 | Architecture map, what is correct, what is partial, what is missing | done |
| 3A.2 | Ranked findings with evidence and the phase that fixes each | done |
| 3A.3 | Capacity formulas and fault-injection design (run in 7.4, development only) | done |
| 3A.4 | Roadmap changes: 4.3 locks every cron; 4.6 drains consumers on shutdown; 4.9 handler timeout and per-queue prefetch; phase 7 gets the scaling recipe (no `container_name`, nginx upstream, `stop_grace_period`, per-role `DB_CONNECTION_LIMIT`, readiness for traffic) and the metrics gaps; delete the unused `LocalStorageStrategy` | recorded, applied in those phases |

### Phase 4. Messaging reliability (audit R3 to R18)

| ID | Item | Status |
|---|---|---|
| 4.1 | Outbox: `next_attempt_at` with exponential backoff and jitter; terminal `DEAD` status; replay for dead rows; alert on dead rows [R3] | done: 5 s doubling to 15 min with jitter, `DEAD` after 8 attempts, `npm run outbox -- list\|replay`, metric `nuts_outbox_dead_events` and alert `OutboxDeadEvents` |
| 4.2 | Outbox: per-aggregate ordering, or declare every consumer order-tolerant [R4] | done: declared order-tolerant, [ADR 0006](adr/0006-outbox-retry-ordering-and-relay-ownership.md) |
| 4.3 | One owner for the relay and the wake-on-commit design written down [R18]. Also wrap every cron in the distributed lock (isolation audit I2) | done: owner and wake design written down (ADR 0006); the four unlocked jobs (low-stock, abandoned-cart, vendor-summary, refund reconciler) now use `runWithCronLock`; five jobs keep their own working hand-written locks |
| 4.4 | Consumers: retry queues with delays (10 s, 1 min, 10 min), an attempt counter header, dead-letter after the last attempt [R6] | done: `<queue>.retry.10s\|1m\|10m`, header `x-nuts-attempt` |
| 4.5 | Classify transient versus permanent errors; permanent go straight to the dead-letter queue [R7] | done: `PermanentConsumerError`, unreadable JSON and validation errors are permanent; malformed email, notification and vendor-follow messages now dead-letter instead of being dropped |
| 4.6 | Idempotent consumers: processed-event record per consumer (the email consumer first) [R8]. Also drain consumers on shutdown (isolation audit I3) | done: `processed_events` table and `ProcessedEventService.runOnce` (email and inventory; notifications and vendor-follow already de-duplicate by key); the outbox row id is the message id; shutdown cancels consumers and waits up to 25 s for in-flight messages |
| 4.7 | Open circuit means delay and retry, not dead-letter [R13] | done: waits 1 minute without using a retry, up to about an hour |
| 4.8 | Circuit breakers: count only timeouts, network errors, 5xx and 429; protect Cloudinary; retry with backoff and jitter for repeatable calls; a gauge and alert per breaker [R9 to R12] | done: `isDependencyFailure` decides what counts (a 4xx or our own bug no longer trips a breaker; Paystack and Brevo errors carry the real upstream status); the timeout now sits inside the breaker so timeouts count; Cloudinary uploads and deletes are guarded; Paystack reads and image deletes retry 3 times with exponential backoff and jitter; `nuts_circuit_breaker_state{dependency}` and alert `CircuitBreakerOpen` |
| 4.9 | Per-queue prefetch and a handler timeout [R15]  Also bind each consumer exactly once [R22] | done: prefetch per queue (emails 5, inventory 1, workflows 5, analytics and audit 20, others 10), 30 s handler timeout counted as a transient failure, a handler is bound once per channel |
| 4.10 | Fix the inventory consumer race with an atomic increment [R21] | done: atomic increment in one transaction, floor at zero corrected under the row lock; also rethrows failures instead of swallowing them |
| 4.11 | Dead-letter alerting by queue and age; runbook entry for replay | done: `nuts_consumer_messages_total{queue,outcome}`, `nuts_consumer_duration_seconds`, `nuts_rabbitmq_dlq_oldest_age_seconds`; alerts `ConsumerDeadLettering`, `DeadLetterQueueOldMessage`, `ConsumerRetriesHigh`; [runbook](../operations/runbooks/dead-letters.md) |

**Done when:** killing a consumer, the broker or a provider mid-flight loses nothing and sends nothing twice (proved by the phase 2 tests).

### Phase 5. Event backbone and the full event catalog (audit sections 1 and 5)

| ID | Item | Status |
|---|---|---|
| 5.1 | Backbone: one envelope, `<aggregate>.<fact>` naming, versioning, publishing through the transaction runner, a queue per consumer, delete the dead routing keys [R19, R20] | done ([ADR 0007](adr/0007-event-backbone-envelope-naming-and-queues.md)): `EventEnvelope` and `parseEnvelope`, the full catalog in `DomainEvents` (naming enforced by a test), `ctx.publish`, queue bindings by exact key (wildcards removed, obsolete bindings unbound at connect), the four dead routing keys deleted |
| 5.2 | Move the 8 in-process events onto the backbone with their existing consumers [R19] | done for the 6 that were emitted (order processing, shipped, delivered, cancelled; payment confirmed, failed): each is written to the outbox in the transaction that changes the state, read by `OrderEventsConsumer` from `q.nuts.order-events` (idempotent by event id) and handled by the unchanged email and notification logic, now `OrderEventNotificationsService`. `referral.reward_credited` has a handler and a queue binding but nothing emitted it before either; its producer is 5.5. `@nestjs/event-emitter` is no longer used (its module registration is removed; the package stays until a dependency clean-up with the lockfile) |
| 5.3 | Webhook inbox: verify, store the raw event once, answer 200, process through the queue [E13] | done: `webhook_inbox` table; the endpoint verifies the signature, stores the raw body once (key = sha256 of the body, so Paystack's retries are recognised) and writes `payment.webhook_received` in the same transaction, then answers 200; `PaymentWebhookConsumer` applies it from `q.nuts.payment-webhooks` with retries and dead-lettering; processed rows are deleted after 30 days |
| 5.4 | Emails through the queue: OTP, welcome, password reset, password changed, order confirmation with PDF, new-device login [E1, E2, E3] | done, with one deliberate exception. Welcome (`user.registered`, email and Google sign-up) and password changed (`user.password_changed`, customers and vendors) are written to the outbox in the same transaction as the change and sent by `UserEmailsConsumer` (`q.nuts.user-emails`). The order confirmation with its PDF invoice is sent by `OrderConfirmationEmailConsumer` (`q.nuts.order-confirmation-emails`) from `payment.confirmed`, retried and de-duplicated instead of fire-and-forget. The new-device alert is new behaviour: `user_known_devices` remembers the browser and system (never the IP) of each customer sign-in; a sign-in from one that is new to an account with history publishes `user.login_from_new_device`, which sends an email and an in-app alert; the first device seen for an account is recorded silently. **OTP emails stay synchronous on purpose:** the plaintext code must never be written to the outbox (kept 90 days), the broker or the dead-letter queue, and a delayed code is useless after it expires; they keep the email circuit breaker. The password-reset code is an OTP, so it is covered by the same decision |
| 5.5 | Referral rewards as an event with an idempotency key [E4] | done: `ReferralRewardConsumer` (`q.nuts.referral-rewards`, one at a time) grants the rewards from `order.delivered`, which is written in the same transaction as the status change (the old fire-and-forget call is gone); de-duplicated by event id, and the grant stays idempotent on its own (`rewardGranted` claimed inside the serializable transaction with the wallet credits). The grant now publishes `referral.reward_credited` in that transaction, so the referrer's email and notification (which had a handler but no producer) finally happen |
| 5.6 | User, vendor, catalog, review, cart, promotion and wallet events from the catalog (about 70 in all) | done for every event that has a consumer, by a deliberate rule: an event is published when something reacts to it, because an event nobody consumes is write load and noise. Live: `user.registered`, `user.password_changed`, `user.login_from_new_device`, `order.processing`, `order.shipped`, `order.delivered`, `order.cancelled`, `payment.confirmed`, `payment.failed`, `payment.webhook_received`, `referral.reward_credited`, `review.created`, `review.deleted`. The rest of the catalog (about 65 names) is defined and tested in `DomainEvents` and is published when its first consumer is built; the candidates with a clear first consumer are `product.price_changed` and `product.restocked` (wishlist alerts, finding H19) and `product.low_stock_detected` (see [scheduled work review](scheduled-work-review.md)) |
| 5.7 | Tracking buffers: recommendation, marketplace and search events batched through the analytics queue; debounce cache invalidation [E5, E7] | done: `TrackingPublisherService` hands each piece of shopper activity to the analytics queue instead of writing to Postgres in the request; the analytics consumer stores it (producer-assigned ids, duplicates skipped, a row pointing at something deleted is dropped). If the broker is down the producer writes the rows itself as before, so nothing is lost. The feed cache is refreshed once per burst of clicks (`RecommendationRefreshService`, 3 s window) after the rows are stored, instead of after every click. Shopper activity is one concept with one type (`ShopperActivity`: who, what they did, what it was done to, where, when) and one event per action, `shopper.<action>` in the standard envelope (`product_viewed`, `searched`, `store_viewed`, `cart_item_added`, `cart_item_removed`, `wishlist_item_added`, `wishlist_item_removed`, `shelf_item_seen`, `shelf_item_clicked`, `shelf_item_dismissed`, `category_viewed`), replacing the home-made `product_view`, `search`, `recommendation_events` and `marketplace_event` labels; a small adapter still reads the old shape for one release (remove `adaptLegacyTrackingMessage` and the `analytics.event` binding after it) |
| 5.8 | Rating aggregate on the product by event [E9]; analytics rollups [E8]; precomputed feeds [E6] | rating aggregate done (E9): `products` carries `rating_count`, `rating_average` and `rating_breakdown` (backfilled by the migration); `review.created` and `review.deleted` are published in the review's transaction and `ReviewAggregateConsumer` (`q.nuts.review-aggregates`) recomputes the summary from the active reviews (recomputed, never incremented, so duplicates and any order give the same numbers); the reviews endpoint now reads the stored summary, which counts every review and not only the latest 100. The "for you" feed is now rebuilt ahead of time (E6, first step): after a signed-in shopper's burst of clicks or a search has been stored, the worker clears their cached feed and recomputes it (`RecommendationRefreshService`, 3 s debounce, the feed registers itself as the warmer), so their next read is a cache hit instead of a multi-second recompute on the request. Guests are not warmed (their feed is keyed by a visitor id the events do not carry), and full per-user precomputation and the analytics rollups (E8) are not done |
| 5.9 | Cache invalidation by event, uploads by signed direct upload and webhook, verify announcement fan-out [E10, E11, E12] | announcement fan-out verified, no change needed (E12, see [scheduled work review](scheduled-work-review.md)). **Not built, on purpose:** cache invalidation by event (E10) would move about 30 inline `del` calls in 12 services behind a queue, losing read-your-writes (a vendor edits a product and the storefront shows the old one for a moment) for a gain the audit rates Low; and signed direct uploads (E11) need a storefront change and a Cloudinary webhook for a Low gain, with the upload already guarded by the Cloudinary breaker. Both are in the backlog until the load test (7.3) shows they matter |
| 5.10 | Cron and timer work reviewed: what becomes a delayed event now, what waits for Temporal | done: [scheduled work review](scheduled-work-review.md). Housekeeping stays cron; deadline-per-object work (order expiry, cart reminders, scheduled announcements, refund reconciliation, account deletion) waits for Temporal rather than being built twice as delayed messages |

**Done when:** every catalog event is published through the outbox in its transaction, has at least one consumer or a recorded reason it has none, and the in-process event emitter is no longer used for business events.

**Result of phase 5.** The backbone is in and in use: one envelope, one naming rule, `ctx.publish` in the transaction, one queue per consumer bound to exact keys ([ADR 0007](adr/0007-event-backbone-envelope-naming-and-queues.md)). Moved onto it: order and payment events, the Paystack webhook (inbox), welcome, password-changed, invoice and the new new-device sign-in emails, referral rewards, review ratings, and the tracking writes; the feed is rebuilt in the worker after clicks. Decided, not built: OTP stays synchronous (the code must not be stored in the outbox, broker or dead-letter queue); events with no consumer are not published; cache invalidation by event, signed direct uploads, analytics rollups and full per-user feed precomputation wait for the load test (7.3) to show they are needed. The referral and payment paths were also run live on the dev stack (a new customer registered with a referral code, bought a product, a signed Paystack confirmation settled it, the order was delivered and the reward granted); that run found that the referral notice was being dropped by the marketing preference, now fixed (it follows "payment alerts").

### Phase 6. Money code made safe

| ID | Item | Status |
|---|---|---|
| 6.1 | Payments onto the transaction runner and `ctx.emit` / `ctx.audit`; split the file by use case | in progress. Step 1 done: everything that talks to Paystack (HTTP through the breaker, response handling, webhook signature check) moved out of the 2,414-line payments service into `PaystackClientService` with its own tests; behaviour unchanged. Step 2 done: refunds (request, submit to Paystack, `refund.*` webhooks, the reconcile job, and settling a processed or failed refund) moved into `PaymentRefundsService`, on the transaction runner, with the audit entries and the customer notice written by `ctx.audit` and `ctx.emit` in the same transaction; the shared money, response and stock-restore helpers are plain functions in `payments/utils`; the refund path now has tests for the claim, idempotent re-requests, settling, failing, mismatched amounts and the reconcile limit. Step 3 done: confirming a charge (verify with Paystack or a signed webhook, then the one transaction that marks the payment paid, starts the order, credits vendor earnings and queues the events, notices and audit entry) and marking a payment failed moved into `PaymentConfirmationService`, on the transaction runner with `ctx.publish`, `ctx.emit`, `ctx.audit` and an after-commit cache clear; the payments service is down from 2,252 to 661 lines. Next: initialising a payment, then the rest of the file | **Step 3 done 5 Dec: starting a payment (checks, atomic reference claim, Paystack call, stored link with the initiated event) is `PaymentInitializationService`; `payments.service.ts` is down from 689 to about 370 lines and delegates to it.**
| 6.2 | Wallets and vendor payouts, including settlement | done for the wallet: all five money-moving methods (credit and debit a user wallet; credit, settle and reverse a vendor's pending earnings) run on the transaction runner, joining the caller's transaction when given one (so a refund's wallet reversal commits or rolls back with the refund); the wallet is off the raw-transaction list and its tests grew from 7 to 16 (ledger rows, never a ledger row for a change the balance could not cover, missing wallet, joining the caller's transaction). There is no payout or withdrawal feature in the code yet, so there is nothing to convert there; the settlement call lives in the orders service and moves with 6.3 |
| 6.3 | Orders and refunds; split the file by use case | in progress. Refunds were split out in 6.1. Step 1 of the orders service (2,985 lines): the query shapes and response mappers (customer, vendor, admin, checkout, applied vouchers, variant labels) moved to `orders/utils` as plain functions with their own tests, and the duplicated stock-restore code now uses one shared, tested helper in `common/utils`. Step 2: the status transition (state machine, stock and discount hand-back, notices, the status event, vendor settlement on delivery) is its own `OrderStatusService` on the transaction runner, with `ctx.emit` / `ctx.publish` and tests for each rule (concurrent change, paid orders refused, stock restored once, settlement uses what was credited). Step 3: checkout is its own `OrderCheckoutService` on the transaction runner, split into lock-and-load the cart, price it, apply vouchers, take the stock, and write the order, with the cache clears moved to after commit; the orders service is down to 693 lines and off the raw-transaction list. Checkout went from three tests to about forty (every cart refusal, live-price sync, voucher maths and fixed usage order, every short line reported at once, saved vs typed address, the idempotent replay and the simultaneous-request race, a payment link that cannot be made yet) |
| 6.4 | The remaining 12 services converted; remove the legacy allowlist in the architecture check | done: the eleven services still on raw `prisma.$transaction` (admin and user auth, sessions, categories, product variants, products, vouchers, referral rewards, vendor follows, the personalised feed, the inventory consumer, the notification dispatcher) now use the transaction runner; single-statement and read-only array transactions became plain calls. The architecture check's legacy list is now an explicit allowed list holding one file, the outbox relay, which cannot depend on the runner because the runner is built on the outbox |
| 6.5 | Split the other very large services (products, discounts, search) by use case [L7] | in progress. Products (3,721 lines) is split: query shapes and the pure response mappers moved to `products/utils` (with tests), the category lookups into `ProductCategoryResolverService`, and the public catalogue (listings by page and cursor, a product page, trending, category previews, cards by id, with their filters and cache keys) into `ProductCatalogService`; the products service is down to about 1,650 lines and keeps writes and the vendor and admin reads. Callers (controllers, recommendations, the cache warmer) now use the catalogue service. A deprecated unused pass-through was deleted. Discounts (2,377 lines) is split too: redeeming codes (`DiscountCodeService`, now 880 lines), creating and maintaining them (`DiscountCodeManagementService`), what the storefront shows about offers (`PublicPromotionsService`), and the shared "is this still a first-time shopper" check (`FirstOrderEligibilityService`), with code normalisation and the response mapper as plain functions; the two copies of the first-order check became one. Search (1,883 lines) is split by who it serves and by what it does: a shared `SearchRunnerService` is the one engine (ask each index, merge by relevance, paginate, cache; the global and the vendor search each had their own copy of it), `CatalogIndexSearchService` searches products, stores and categories, `AdminIndexSearchService` adds users, orders and discount codes (reachable only from the admin search), `SearchService` (454 lines) is the storefront, `AdminSearchService` the admin, `VendorSearchService` a vendor's own store (always scoped to that vendor), `SearchOperationsService` status and reindex, and `SearchCacheService` the Redis layer, which never makes search fail; types, constants and input helpers have their own files and cache keys are unchanged. All three parts of 6.5 are done; no file in the search module is over 460 lines. One thing noticed and left alone: the admin autocomplete endpoint uses the storefront's autocomplete, so it can only suggest products, stores and categories, not users or orders |
| 6.6 | Idempotency review of every write that moves money or stock (keys, unique constraints, replays) | done: [the review](money-and-stock-idempotency.md) lists every such write, its guard and the test that proves it. Two real gaps were found and fixed: the wallet ledger had no database-level guard against a duplicate entry (now one SALE, COMMISSION and REFUND per vendor per order and one REFERRAL credit per referral, enforced by the database), and the admin and vendor stock adjustments applied again on every retry (they now take a request id, recorded in the adjustment's own transaction, and the web sends one per intended adjustment). The product adjustment also now records who made it |
| 6.7 | Remove the "marketplace mix" shelf and rebuild the home shelves | done for the first shelf. "Good place to start" is built on the server in one request (`GET /recommendations/good-place-to-start`): a daily spread across stores (the old marketplace mix, now `starter sampler`) topped up with the shopper's own picks, composed by one pure, tested function; each item says where it came from; if one part fails the shelf is built from the other. The browser no longer stitches two requests together. The old `marketplace-mix` route and the `HOME_MARKETPLACE_MIX` surface have been removed. "For you" and the other shelves keep their own endpoints. Still ahead: a "why am I seeing this" line per item (the source is already in the response) and per-shelf measurement in the admin report |
| 6.8 | Shopper activity, one coherent module and one name | done in two steps. (1) The analytics module is split in two: `tracking` (takes behaviour in, stores it through one shared store used by both the queue consumer and the direct fallback, refreshes recommendations, prunes old data with one policy-driven retention job in place of three hand-copied ones) and `analytics` (reporting only). The four producers lost their own duplicate "queue, else write" code. `marketplace_events` became `shopper_activity` (migration renames the table, its constraints and indexes, and a later migration drops the temporary view that kept the old name working during the rollout); the engagement report is `ShopperEngagementService` at `/admin/analytics/shopper-engagement` (the old `marketplace-performance` path is gone). (2) Merging `product_views`, `search_queries` and `recommendation_events` into the one table is not done: it moves the biggest tables and every reader, and is a separate, measured project |

**Done when:** the architecture check's legacy list is empty and payments, wallets and refunds write critical audit events atomically.

### Phase 7. Production readiness (my additions; veto any you do not want)

| ID | Item | Status |
|---|---|---|
| 7.1 | Runbooks: dead-letter replay, stuck outbox, Redis down, RabbitMQ down, Brevo down, Paystack down, bad migration | todo |
| 7.2 | SLOs and alert tuning from the dashboard (latency, error rate, queue age) | todo | **Done 5 Dec: [Service level objectives](../operations/slos.md), 8 recording rules and 2 alerts in `ops/prometheus/slo.yml`.**
| 7.3 | Load-test baseline (checkout, feeds, search) and a recorded capacity limit | todo |
| 7.4 | Chaos checks: kill worker, jobs, api, broker, Redis during traffic | todo |
| 7.5 | Backup and restore drill for the database | todo |
| 7.6 | Secrets inventory and rotation plan; PII and log redaction review; data retention and account deletion policy | todo | **Done 5 Dec: [Secrets and personal data](../operations/secrets-and-pii.md); personal data added to log redaction with a test. Rotating the Temporal key is still yours.**
| 7.7 | API deprecation: remove the legacy route aliases on a published date | todo | **Done 5 Dec: audited the live API (233 operations, no duplicate or deprecated routes, no route takes a list of paths); an architecture rule now keeps it that way.**
| 7.8 | ADRs for the decisions in this plan (event model, layout, naming, hosting, Temporal) | todo |

### Phase 8. Temporal

| ID | Item | Status |
|---|---|---|
| 8.1 | Temporal worker in the dev stack; its target stops showing "down"; a sample workflow survives a worker restart | todo |
| 8.2 | W1 order payment expiry behind a flag, beside the old job for a week, then the job is removed | todo |
| 8.3 | W2 refunds, W6 announcements, W7 abandoned carts, W8 account deletion, each the same way | todo |
| 8.4 | Fulfillment on Temporal | todo |

### Phase 9. Delivery operation

| ID | Item | Status |
|---|---|---|
| 9.1 | Deliveries and NUTS House (see [Delivery and inventory design](delivery-and-inventory-design.md), approved 6 December 2026: its build order replaces the older phase list) | todo | **core done 5 Dec**
| 9.2 | Lagos pricing and ETA (phase 2) | todo |
| 9.3 | Rider tracking (phase 3) | todo |
| 9.4 | Proof of delivery (phase 4) | todo |

### Phase 10. Polish

| ID | Item | Status |
|---|---|---|
| 10.1 | The font mismatch (needs your screenshot or the page name) [H12] | you |
| 10.2 | Remaining backlog and any slow screens the metrics show | todo |

### Staging track (paused; resumes when you say, or after phase 5 at the latest)

| ID | Item | Status |
|---|---|---|
| S1 | Render api back to one process: delete `PM2_APP`, `DB_CONNECTION_LIMIT=10`; run `scripts/verify-deploy.sh` | you |
| S2 | Check the web service's health check (a 429 was reported) and the api's "Instance failed" message | you, then me |
| S3 | Keys saved in the Render env group (done by you; names in the Render guide) | you |
| S4 | Collector that sends staging metrics to Grafana Cloud, dashboard import, alerts | me |
| S5 | GitHub Action that runs `verify-deploy.sh` after each merge to `staging`; one image built per commit and promoted, not rebuilt | me |
| S6 | Add the staging outbound addresses to Brevo's authorised IPs (or turn the block off) | you |
| S7 | A paid instance of 1 to 2 GB, then `PM2_APP=api,worker,jobs`, then each program as its own service; `AUTO_MIGRATE=false` on queue-worker and scheduler | you decide the size, me the config |
| S8 | Temporal Cloud worker image, service entry, smoke check | me, then you |
| S9 | Log destination decision | you |

### Your own items, any time

1. Add your current IP to Brevo's authorised IPs, then replay any dead-lettered emails with `npm run dlq -- replay --dry-run` first.
2. Send a screenshot or page name for the font mismatch.
13. Say "commit" when you want these documents saved.

## 5. Switches that undo things quickly

| If this goes wrong | Do this |
|---|---|
| Roles cause trouble on a server | `PM2_APP=all` on the api service (one program does everything again) |
| PM2 causes trouble | `PM2_ENABLED=false` (plain Node process) |
| Temporal causes trouble | There is no switch: Temporal is required since Stage 4a. Start events wait in the outbox and the trigger queues retry until it is back; stop the `workflow-worker` to pause workflows |
| A bad deploy | Redeploy the previous image tag; migrations are additive, so the old version still runs |

## 6. Future directions considered

Each was weighed and **not adopted for now**. The last column is the signal that would make us look again.

| Direction | Why not now | Revisit when |
|---|---|---|
| **Each program as its own service** | Needs more paid services than the budget allows; for now the backend runs in one service (one process, or three once the instance has about 1 to 2 GB) | When the budget allows: then api, queue-worker and scheduler each get their own service |
| **Free hosting tiers** (Render free, others) | Free services sleep when idle, background workers are not part of Render's free plan, and instance hours run out. A sleeping worker does no work | Only for throwaway demos |
| **AWS (ECS on Fargate or EC2)** | New accounts get credits and a six-month plan, then it is paid; the setup work (networking, load balancer, registry) is large for a team this size | When staging outgrows the first host, or a requirement (region, compliance, private networking) demands it |
| **Kubernetes** | Operational weight far beyond the need | Many services, many teams, or autoscaling needs |
| **Web on Vercel** | Puts web and api on different domains, which can break login cookies and CSRF protection; needs those settings re-checked first | A measured need for its edge network, after the cookie and CSRF design is verified |
| **Tilt for local development** | Compose is the common standard and is already in the repo | If Compose logs and restarts prove too clumsy |
| **Self-hosted Temporal** | You would run and upgrade a cluster | Cost or data-residency needs outweigh the work |
| **Splitting the worker further** (analytics apart from email) | No measured problem | A growing queue or rising event-loop lag on the worker |
| **A separate real-time (SSE) gateway** | Thousands of open streams are not yet competing with normal requests | Stream count starts to hurt request latency |
| **Separate admin or vendor API** | No separate teams or scaling needs | Different scaling or security requirements per audience |
| **A trained recommendation model** | The deterministic ranker is explainable and enough | Enough data and a measured ceiling in the current ranker |

Rule used throughout: split or add something when a measured problem justifies it, not before.

## 7. What I need from you

1. **Decision 3.8** (database naming): I recommend keeping existing columns and applying snake_case to every new table and column, recorded as an ADR.
2. Say "commit" for the documents, then "go" for phase 1.
14. Anything in phase 7 you want removed.
