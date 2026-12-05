# Processes, health and monitoring

The API image runs as independent roles (`api`, `events`, `workflows`, the last on its own Debian image). Each role is its own container and runs under PM2 (`pm2-runtime`), so a crash in one does not stop the others. Design and rationale: [ADR 0003](../architecture/adr/0003-process-model-audit-pipeline-and-durable-workflows.md) and the [platform reliability plan](../architecture/platform-reliability-plan.md).

## Roles

| Role | Compose service | Starts | Health | Metrics port |
|---|---|---|---|---|
| `api` | `api-prod` | HTTP, SSE | `GET :3001/api/v1/health` (liveness), `/api/v1/health/ready` | 9464 |
| `events` | `events-prod` | RabbitMQ consumers (the groups in `EVENTS_GROUPS`, default all), outbox relay (its 10-second poll is the guarantee; a Redis hint on `nuts:outbox:wake` from the writing process wakes it at once) | `GET :3002/health` | 9464 |
| `workflows` | `workflows-prod` | Temporal workflows, activities and the Temporal Schedules that run every scheduled job (see [temporal.md](temporal.md)) | `GET :3004/health` | 9465 (9467 in development) |

There is no `scheduler` process: the nine former cron jobs are Temporal Schedules created and served by `workflows`. `all` (`PROCESS_ROLE=all`) is the single-process debug role.

What each process runs is decided by the root module it boots, not by a check at run time: `api` boots `AppModule` (no consumers, no outbox relay), `events` boots `EventsModule.forGroups(...)`, `workflows` boots `WorkflowsModule`, and `all` boots `AllModule` (the api plus every consumer, each loaded once). See the Stage 5b section of [event-driven-design.md](../architecture/event-driven-design.md#composition-roots-each-process-loads-only-what-it-runs-stage-5b).

In local development the same programs are the Compose services `api`, `events`, `workflows` and `web` (no `-prod` suffix: the suffix exists only because the dev and production variants share one compose file, where service keys must be unique).

## Naming

One name per component, used identically everywhere: the Compose service, the PM2 program, the `PROCESS_ROLE` value, the image, the per-program env vars (`EVENTS_HEALTH_PORT`, `WORKFLOWS_METRICS_PORT`), the `npm run dev:<name>` script, dashboards and docs.

| Component | Name | What it does |
|---|---|---|
| HTTP | `api` | requests, login, checkout, live notifications |
| Event consumers | `events` | consumes RabbitMQ, runs the outbox relay |
| Workflow engine | `workflows` | runs Temporal workflows, activities and Temporal Schedules (every scheduled job) |
| Single process (debug) | `all` | everything in one process; not how staging runs |
| Frontend | `web` | Next.js app |
| Data and tools | `postgres`, `redis`, `rabbitmq`, `temporal`, `prometheus`, `grafana` | |

History: `events` was `queue-worker`, `workflows` was `workflow-worker`, and the `scheduler` process was removed (Stage 5a of the event-driven migration). Older ADRs and audits still use the old names.

Rules:

1. Names say what the thing does; never a bare `worker` or `jobs`.
2. The environment lives in the Compose **project name** (`nuts-dev`; use `-p nuts-staging` for staging), which groups the containers in Docker Desktop.
3. Container names are fixed and clean, with no `-1` suffix: `nuts-dev-<service>` for development (`nuts-dev-api`, `nuts-dev-events`, `nuts-dev-workflows`) and `nuts-<service>` for the production profiles (`nuts-api`). A fixed name means a service cannot be scaled with `--scale` in Compose; production scales on the host platform instead. `docker compose exec <service> ...` still works.
4. Images are `nuts/<component>:<tag>`: `nuts/api:dev` (reused by `events`), `nuts/api-workflow:dev` (the Debian build that runs the `workflows` program; its Dockerfile targets keep the older names `dev-workflow` / `runner-workflow`), `nuts/web:dev`. Local production-profile builds use the tag `local`; releases should be tagged with the git SHA, never `latest`.
5. Volumes keep fixed names (`nuts_dev_postgres_data`, ...) so changing the project name never touches data.
Under PM2 (every container) the program is chosen by **`PM2_APP`**: `all`, `api`, `events` or `workflows`. The PM2 file then sets `PROCESS_ROLE` itself, so setting `PROCESS_ROLE` in an environment has no effect there; it only matters when PM2 is disabled. **`PM2_APP` defaults to `all`** (everything in one process, exactly as before the split), so a service nobody has configured keeps working; split environments set it explicitly on each service.

**Deploy order matters.** Queue consumers run only in `events-prod`, and workflows and scheduled jobs only in `workflows-prod`. The repository does not deploy to a host, so the host's compose file must contain all three services before `api-prod` moves to the `api` role; otherwise nothing consumes queues or runs jobs. To run everything in one container temporarily, set `PM2_APP=all` on `api-prod` (this is also the default).

**Rollback:** set `PM2_ENABLED=false` to start one plain Node process instead of PM2 (the role then comes from `PROCESS_ROLE`, default `all`).

## PM2 behaviour (`apps/api/ecosystem.config.cjs`)

- Restarts a crashed process with exponential backoff; gives up after 10 quick failures so the container healthcheck takes over.
- Restarts gracefully above `PM2_MAX_MEMORY` (default 600M) and allows `PM2_KILL_TIMEOUT_MS` (default 30 s) to drain.
- `PM2_API_INSTANCES` above 1 turns `api` into cluster mode; only do this after raising CPU limits.
- Logs are structured JSON on stdout; read them with `docker compose logs <service>`.

## Metrics

Each role serves Prometheus metrics on the internal `METRICS_PORT` (off when unset; never publish it or route it through nginx). Set `METRICS_TOKEN` to require `Authorization: Bearer <token>`.

| Series | Meaning |
|---|---|
| `nuts_http_request_duration_seconds` | API latency by method, route and status class |
| `nuts_db_transaction_duration_seconds`, `nuts_db_transaction_retries_total` | Transaction time and conflict retries by transaction name |
| `nuts_outbox_pending_events`, `nuts_outbox_oldest_pending_age_seconds` | Outbox backlog and the age of its oldest event (best "pipeline stuck" signal) |
| `nuts_rabbitmq_up`, `nuts_rabbitmq_queue_messages`, `nuts_rabbitmq_queue_consumers` | Broker connection, queue depth and consumers; the dead-letter queue should stay at 0 |
| `nuts_process_*`, `nuts_nodejs_*` | Memory, CPU, event-loop lag, GC |

Alert rules are in [`ops/prometheus/alerts.yml`](../../ops/prometheus/alerts.yml) and an example scrape config in [`ops/prometheus/prometheus.example.yml`](../../ops/prometheus/prometheus.example.yml). They work with a self-hosted Prometheus or can be imported into a hosted Grafana stack.

## Common checks

- Is the pipeline healthy? `nuts_outbox_oldest_pending_age_seconds` near 0 and `nuts_rabbitmq_queue_messages{queue="q.nuts.dlq"}` equal to 0.
- A queue is not draining: confirm `events-prod` is up (`curl :3002/health` inside the network) and the queue's consumer count is above 0.
- Scheduled jobs did not run: they are Temporal Schedules now. Check `temporal schedule list` and `temporal schedule describe --schedule-id job:<name>` for recent actions, and that `workflows` is up (it creates the schedules and runs the jobs).

## Silent failures: heartbeats and `verify-deploy`

If the events or workflows program is not running, nothing errors: queued emails, notifications, scheduled jobs and workflows simply stop. To make that loud:

- The events and workflows programs write a heartbeat to Redis every 30 s (`nuts:heartbeat:events`, `nuts:heartbeat:workflows`): `EventsModule` provides the first sender (so `events` and `all` write it) and `WorkflowsModule` the second (workflows is always its own process).
- `GET /api/v1/health/background` returns 503 with a plain-language explanation if a heartbeat is stale or missing, or if any work queue has no consumer. The workflows heartbeat always counts: Temporal is required. It is **not** used as a container health check, so a missing program never takes the API out of rotation.
- `scripts/verify-deploy.sh <base-url>` runs the three health checks and exits non-zero on any failure. Run it after every deploy.
- The API (and `all`) logs an error 90 s after starting if the programs it relies on are missing (`HeartbeatWatchdogModule`, imported by `AppModule`).
- Metric `nuts_background_up{target}` (targets `events` and `workflows`) and alerts `BackgroundProgramNotRunning` (heartbeat stale or missing, either target) and `ProgramDown` (a scrape target is down, `workflows` included), critical after 3 minutes.

## Alert rules for processes and workflows

| Alert | Fires when |
|---|---|
| `ProgramDown` | any `nuts-*` scrape target is down for 3 minutes (`workflows` included: Temporal is required) |
| `RoleMissing` | no api or events series is up. Kept next to `ProgramDown` because `up == 0` cannot fire when the targets are missing altogether (scrape jobs removed or misconfigured); `absent()` can |
| `BackgroundProgramNotRunning` | heartbeat missing or stale (see above) |
| `WorkflowFailures`, `WorkflowTaskFailures`, `ActivityFailuresHigh` | Temporal SDK counters `temporal_workflow_failed`, `temporal_workflow_task_execution_failed`, `temporal_activity_execution_failed` from the `workflows` program's own metrics endpoint (job `nuts-workflows`, port 9467 in development). A failed workflow task means workflow code is broken or a change is non-deterministic: critical |
| `WorkflowTaskScheduleToStartLatencyHigh`, `ActivityScheduleToStartLatencyHigh` | p95 above 5 s (milliseconds: the program does not enable `useSecondsForDurations`) |

The Temporal metric names were checked against the native library shipped with `@temporalio/worker` 1.27.0. The rules match the counters with or without a `_total` suffix because the exporter's suffix was not verified against a running `workflows` process. The dashboard has matching panels under "Workflows (Temporal)".

## Operations alerts in the app

Problems in the messaging pipeline also reach the admins as in-app notices through the `ops-alerts` consumer: a dead-lettered message, an outbox row marked DEAD, a stalled outbox, a failing payment webhook, an announcement that failed. One notice per kind and queue (or key) per 10 minutes, with a count of held-back repeats. Design: [Operations events and ops-alerts](../architecture/event-driven-design.md#operations-events-and-ops-alerts-stage-3g-2).

## Request ids

Every request gets an id (`X-Request-Id`). It is carried through the outbox into the RabbitMQ message header (`x-request-id`), restored for the consumer that handles the message, added to every log line written while handling it, stored in `audit_logs.requestId` and set as a memo on Temporal workflows started from the request. To follow one request, search the logs for its id.

## Dead-letter queue

`npm run dlq --prefix apps/api -- list | replay | purge`; see [Running and testing locally](local-development.md#6-dead-letter-queue). The `DeadLetterQueueNotEmpty` alert fires when anything is waiting.

## Why RabbitMQ shows so many queues

On 5 December 2026 the development broker held **130 queues**: 34 main queues and 96 retry queues. The same day the retries were moved to **three shared queues**, so it now holds **37 queues**: 34 main and 3 retry. One queue per consumer is how the design works, not a sign of a problem.

- **One queue per consumer** (33 of the 34 main queues, one consumer each, 32 running at that moment). Every event goes to an exchange and each consumer binds its own queue to the events it wants ([ADR 0007](../architecture/adr/0007-event-backbone-envelope-naming-and-queues.md)). That gives each consumer its own copy of every event, its own backlog, its own retries and its own dead letters, so a slow or failing consumer (say, the email provider) cannot hold up another (stock, wallets) and a backlog is visible by name.
- **The 34th is the dead-letter queue** (`q.nuts.dlq`). It has no consumer on purpose: people inspect it with the dead-letter tool ([Dead letters and failed events](runbooks/dead-letters.md)).
- **3 shared retry queues** (`q.nuts.retry.10s`, `.1m`, `.10m`), one per delay step, serve every consumer. A failed message is published to the delay's exchange (`nuts.retry.10s` and so on) with its own queue's name as the routing key; when the delay ends the broker dead-letters it through the default exchange with that same key, which puts it back on the queue it came from. They are empty almost all the time. (Before 5 December each consumer had three of its own: 96 queues.)
- **The cost is small:** with 130 queues, 32 consumers and the connections the broker took about 80 MB of RAM and a few percent of one CPU, with no message waiting. Brokers in production teams commonly run dozens to hundreds of queues for the same reason; the number to watch is not how many exist but whether any has a backlog or has lost its consumer.

The dashboard therefore shows **the total consumers running** and **the queues that lost their consumer** (should be 0), and plots only the **8 busiest queues** for "messages waiting", instead of one line for each of the 33.

**Options that were considered and not taken:**

| Option | Why not now |
|---|---|
| Merge queues (for example the three email queues, or the six `wf-` trigger queues) | It would show fewer lines in Grafana but it joins their failures and backlogs, which is the thing the separate queues buy. Group them in the dashboard instead if the count bothers you |
| Share one retry queue per delay step (3 queues instead of 96) | **Done 5 December 2026**, tested live: a probe message published through `nuts.retry.10s` returned to its own queue after 10.1 s |
| The delayed-message plugin | Adds a broker plugin to install and keep up to date |

## Dashboard

[`ops/grafana/nuts-overview.json`](../../ops/grafana/nuts-overview.json): health at a glance, queues and outbox, API traffic and latency, transaction timing, process memory, event-loop lag and CPU. Import it into Grafana and choose your Prometheus data source. HTTP metrics are recorded for every response, including those rejected by middleware or guards (401, 403, 429), under the route label `unmatched` when no route matched.

## Rate limits

The API limits calls per caller address: 100 per minute overall, 10 per minute for session refresh, and 5 per minute for sign-in, registration and one-time codes. A caller over the limit gets HTTP 429 with the message "Too many requests. Please wait N seconds and try again.", the error code `RATE_LIMITED`, and a `Retry-After` header of the seconds really left (never 0). The web app reads it and pauses session refreshes for that long instead of retrying.

The limit only works if the API sees each visitor's real address:

- **Production with nginx:** nginx sends `/api/` straight to the API with `X-Forwarded-For`, so each visitor has their own limit.
- **Render:** the platform's edge adds `X-Forwarded-For` to the web service, and the web service's `/api` rewrite passes incoming headers on to the API. Check the API log of a rejected request (`Request rejected`) shows different `ip` values for different people.
- **Local Docker (`npm run dev`):** nothing sits in front of the web server, so the API sees the web container's address for every browser call and all your tabs share one limit. Expect to reach the refresh limit sooner while testing; it is not what customers see.

## Splitting events and workflows (optional)

The default is one `events` process (every consumer group) and one `workflows` process (every task queue). Both can be split without changing queues or behaviour, to isolate a noisy area or scale it on its own.

**Events: `EVENTS_GROUPS`.** A comma-separated list of consumer groups; empty or unset runs all of them; an unknown name stops the start-up with the list of valid names. Run each group in exactly one process type.

| Group | Consumers |
|---|---|
| `payments` | payment-webhook, order-confirmation-email, refund-events, wallet-ledger, refund-reconcile and payment-verification triggers |
| `orders` | stock-release, voucher-release, order-payment-expiry trigger, referral-reward |
| `notifications` | emails, in-app and push notifications, user and vendor lifecycle mails, wallet events, wishlist alerts, announcement fan-out, security alerts, order events |
| `catalog` | inventory, low-stock, review-aggregate, cache-invalidation |
| `analytics` | tracking |
| `platform` | audit, workflow-start, ops-alerts |
| `lifecycle` | account-deletion, announcement-publish and cart-recovery triggers |

Every events process also runs the outbox relay and the `events` heartbeat (the relay is safe to run in several processes: it claims rows with `FOR UPDATE SKIP LOCKED`). **Workflows: `TEMPORAL_TASK_QUEUES`** (already existed): `nuts-default`, `nuts-payments`, `nuts-fulfillment`, `nuts-comms`, `nuts-lifecycle`.

**In production** the same image runs each group as its own deployment, with its own resources and autoscaling: events deployments scale on the depth of their queues, workflows deployments on Temporal schedule-to-start latency for their task queues. Serve every group and every task queue exactly once, or its queues stop being consumed. The `events` heartbeat is shared, so it stays fresh while any one events deployment is alive and `/api/v1/health/background` will not notice a single stopped group; alert per deployment (`up{job=...}`, queue depth). The repository ships no compose rehearsal of a split, and nothing here has been run against a live broker or Temporal.
