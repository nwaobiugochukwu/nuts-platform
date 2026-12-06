# Temporal (durable workflows)

Temporal runs the multi-step, long-running business processes (payment expiry, refunds, announcements, delivery and store drop-off deadlines, payouts). RabbitMQ stays for fire-and-forget fan-out. Design: [ADR 0003](../architecture/adr/0003-process-model-audit-pipeline-and-durable-workflows.md); workflow catalogue: [platform reliability plan](../architecture/platform-reliability-plan.md#63-workflow-catalogue-from-the-scan).

**Status: required.** Since Stage 4a Temporal is not optional (there is no on/off flag). Five business workflows run (order payment expiry, refund reconciliation, announcement publishing, cart recovery, account deletion). They are started, signalled and cancelled by trigger consumers in the `events` role that react to events; no service calls Temporal. See [the event-driven design](../architecture/event-driven-design.md#workflow-trigger-consumers-stage-4a).

## Pieces

| Piece | Where | Notes |
|---|---|---|
| Client | `WorkflowClientService` | Lazy connection, idempotent `startWorkflow` (the workflow id is the business key), `signalWithStart`, `signal` (false when no run exists), `terminate`, `describe`, and an `idReusePolicy` on starts. No disabled mode: if the connection fails every call throws, so the trigger consumer fails the message and the queue retries it. Used only by the trigger consumers and `WorkflowStartConsumer`. |
| Start from a transaction | `ctx.startWorkflow(...)` | Written to the outbox in the same transaction as the change; the relay publishes `workflow.start`; the `events` role's `WorkflowStartConsumer` starts it. Duplicates are harmless. |
| Workflows | `infrastructure/workflows/workflows/` | Deterministic sandbox code: only `@temporalio/workflow` and pure modules (enforced by `npm run check:architecture`). Export each one from `index.ts`. |
| Activities | `modules/<domain>/activities/` (generic ones in `infrastructure/workflows/activities/`) | All I/O (database, HTTP, messages). Must be idempotent; Temporal retries them. Each workflow declares its activity contract (an interface in the workflow file) and the module's activity class implements it, so `infrastructure/` never imports `modules/`. Register new providers in `bootstrap/workflows.module.ts` and `bootstrap/build-activities.util.ts`. |
| Workflows program | `bootstrap/workflows.ts`, role `workflows` | Polls the task queues in `TEMPORAL_TASK_QUEUES` (default all five). Health on `HEALTH_PORT` (default 3004); SDK metrics on `TEMPORAL_METRICS_PORT`. |

Task queues: `nuts-default`, `nuts-payments`, `nuts-fulfillment`, `nuts-comms`, `nuts-lifecycle`, one per concern so a noisy queue cannot starve payments.

## Running it locally

```bash
docker compose --profile dev up -d temporal        # server on :7233, UI on http://localhost:8233, namespace nuts-dev
# in apps/api/.env.development:
#   TEMPORAL_ADDRESS=localhost:7233
#   TEMPORAL_NAMESPACE=nuts-dev
npm run build --prefix apps/api
npm run pm2:workflows --prefix apps/api      # or: node -r tsconfig-paths/register dist/bootstrap/workflows.js
```

Workflow tests use Temporal's time-skipping test server (downloaded on first run), so a six-hour timer finishes in milliseconds: `npm run test:workflows --prefix apps/api` (also part of `npm test`). They need Node's `--experimental-vm-modules` flag, which would break other specs, so they run as a separate Jest invocation.

Every workflow has a spec beside it (`workflows/<name>.workflow.spec.ts`; the default `jest` run ignores them, `npm test` and `npm run test:ci` run them afterwards). The shared setup is `infrastructure/workflows/testing/workflow-test-harness.util.ts`: it starts the time-skipping server, serves the real workflow bundle with stub activities and records each call with its clock time. In a spec, `env.sleep(...)` moves the clock forward while a workflow waits, and awaiting the workflow result lets it skip ahead on its own. To run one spec: `NODE_OPTIONS=--experimental-vm-modules npx jest cart-recovery.workflow --testRegex '.*\.workflow\.spec\.ts$' --testPathIgnorePatterns /node_modules/` from `apps/api` (put the file pattern first, before the options). The first run downloads the test server, and bundling takes several seconds per test file.

## Payment verification workflow

`paymentVerificationWorkflow` (id `payment-verification:<paymentId>`, queue `nuts-payments`) verifies a payment with Paystack 15 minutes, 1 hour, 6 hours and 24 hours after it was initiated (cumulative, about 31 hours), stopping as soon as the payment is no longer pending or `paymentSettled` arrives. A payment still pending after the fourth check produces a `payment.reconciliation_needed` (charge) admin notice: "A payment could not be verified". A payment that Paystack reports as paid for a cancelled or expired order is never settled automatically; it raises the same notice at the first check that sees it. If Paystack is unreachable the check is retried (30 s, doubling, up to 10 min, 5 tries) and then counted as still pending. To investigate a notice, look at the payment in Paystack and the order in the admin screen, then refund or reconcile by hand.

## Schedules (the former crons)

Scheduled work (retention purges, outbox prune and stalled report, processed-event and claim cleanup, abandoned-cart purge, the vendor weekly summary) runs as Temporal Schedules, not `@Cron`. There is one schedule per job, id `job:<name>`, started by the `workflows` program: on every start it creates missing schedules, updates existing ones to match `SCHEDULED_JOBS` and deletes `job:` schedules that are no longer listed. Each tick starts `scheduledJobWorkflow`, which runs the job through the `runScheduledJob` activity (overlap policy SKIP, so a tick during a still-running job is dropped; the job's Redis lock is a second guard). Manual edits to a schedule are overwritten at the next `workflows` start, except a pause, which is kept.

```bash
temporal schedule list --namespace nuts-dev
temporal schedule describe --namespace nuts-dev --schedule-id job:abandoned-cart-purge
temporal schedule trigger --namespace nuts-dev --schedule-id job:abandoned-cart-purge   # run it now
temporal schedule toggle --namespace nuts-dev --schedule-id job:abandoned-cart-purge --pause --reason "maintenance"
```

To add a job: add a definition to `SCHEDULED_JOBS` and a handler to `SCHEDULED_JOB_HANDLERS` (`bootstrap/activities/scheduled-job.activities.ts`), and import the owning module in `workflows.module.ts`. To retire one, remove it from the list: its schedule is deleted at the next start. `@Cron` is forbidden by the architecture check (`api:8`).

## Failure reporting

When the last retry of a workflow's key activity fails, the workflow calls the `reportWorkflowFailure` activity and then rethrows, so Temporal still shows the run as failed. The activity publishes `workflow.failed` (workflow type, workflow id, task queue and a short sanitized reason, no personal data) to the outbox; the `ops-alerts` consumer notifies the admins in the app, at most one notice per workflow type every 10 minutes. The announcement workflow also marks the announcement FAILED (`announcement.failed`). The report is best effort: if it cannot be sent, the original error is still the one Temporal records. To act on an alert, open the workflow id in the Temporal UI, fix the cause, and start the workflow again by replaying the triggering event or, for an announcement, publishing it again from the admin screen. New workflows should wrap their key activity the same way (`reportFailureAndRethrow` from `workflows/workflow-failure.util.ts`) and add their own spec.

## Who starts what

| Trigger consumer | Queue | Events |
|---|---|---|
| order-payment-expiry-trigger | `q.nuts.wf-order-payment` | `order.placed` (start), `order.paid` (signal) |
| refund-reconcile-trigger | `q.nuts.wf-refund` | `payment.refund_requested` (start) |
| payment-verification-trigger | `q.nuts.wf-payment-verification` | `payment.initiated` (start), `payment.confirmed` / `payment.failed` (signal `paymentSettled`) |
| cart-recovery-trigger | `q.nuts.wf-cart-recovery` | `shopper.cart_item_added/removed` (signal with start), `cart.cleared`, `order.placed` (close) |
| account-deletion-trigger | `q.nuts.wf-account-deletion` | `user.deactivated` (start), `user.reactivated` (signal) |
| announcement-publish-trigger | `q.nuts.wf-announcement` | `announcement.scheduled` (start), `announcement.rescheduled` (terminate, then start), `announcement.archived` (terminate) |

If Temporal is down, these consumers throw, the messages go through the retry queues (10 s, 1 min, 10 min) and then the dead-letter queue; replay from there once Temporal is back. Starts are idempotent: the workflow id is the business key.

## The image

The Temporal native core has **no musl build**, so the `workflows` program cannot run on the Alpine API image. The Dockerfile has a Debian target, `runner-workflow`, built from `builder-glibc`; compose service `workflows-prod` (profiles `prod` and `staging`) uses it. A plain `docker build` still produces the Alpine `runner`, because that stage stays last. The target and image names (`dev-workflow`, `runner-workflow`, `nuts/api-workflow`) predate the rename and are kept on purpose; the program the Debian image runs is `workflows`.

## Production

Recommended: **Temporal Cloud** for production (the server's database, upgrades and backups are the real burden; check current pricing), self-hosted dev server for development, and Cloud or a separate self-hosted cluster for staging. Never run the Temporal server on the same memory-limited host as the API. Set `TEMPORAL_ADDRESS=<namespace>.<account>.tmprl.cloud:7233`, `TEMPORAL_NAMESPACE=<namespace>.<account>` and `TEMPORAL_API_KEY`. Keep the Web UI behind authentication, never public.

## Rules for new workflows

- Never change a running workflow's code without versioning (`patched()`); add a replay test against a saved history before deploying.
- Use the business key as the workflow id (`order-payment:<orderId>`); start with `ctx.startWorkflow` so the start commits with the data.
- Signals for outside events (webhooks, admin decisions), timers for deadlines, child workflows for fan-out.
- Money activities check current state before acting and carry an idempotency key.
- A database transaction never spans two activities.
