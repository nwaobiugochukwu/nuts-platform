# Development dataset

Believable stores, customers, products, orders, reviews, wallets and notifications for local work (about 1,900 products, 3,200 customers, 9,000 orders). It is plain SQL in one transaction: it runs no application code, so no email, queue event, workflow or payment call is ever made.

| Command | What it does |
|---|---|
| `npm run db:dev-data` | Adds the dataset (does nothing if already loaded) |
| `npm run db:dev-data:reload` | Removes it, then loads it again |
| `npm run db:dev-data:check` | Read-only report of what is loaded |
| `npm run db:dev-data:unload` | Dry run: counts the rows it would remove |
| `npm run db:dev-data:unload:apply` | Really removes them |
| `npm run db:measure:cases` | Per-case numbers and query timings |

- Every row it adds is recorded in `dev_data.loaded_rows`, so unloading removes exactly those rows and never touches real data.
- The loader verifies itself (`sql/90-verify.sql`): valid UUID ids, no "seed" in visible text, emails only on domains that cannot receive mail, order totals and wallets that add up, nothing dated in the future. A failed check rolls everything back.
- Demo logins: `demo.customer@nuts.example` and `demo.vendor@nuts.example`, password `DemoPass#2026` (change with `DEMO_PASSWORD`)
- Demo admins: `npm run db:demo-admin` creates `demo.admin@nuts.example` (every admin screen) and `demo.nutshouse@nuts.example` (NUTS House console only) with the same password; sign in at `/auth/admin/login`. It only runs against the local `nuts-dev-*` containers. The api container must be running so the password hash is made the same way the app makes it.
- To try changes safely: `bash scripts/dev-data/run.sh scratch`, then `PGDATABASE=dd_scratch bash scripts/dev-data/run.sh load`.
