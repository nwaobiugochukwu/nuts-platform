# Dependency outage runbook

What happens, what you will see and what to do when one of the platform's dependencies goes down. The
Redis, RabbitMQ and Postgres rows were observed in drills on 5 December 2026 (see
[Resilience drills](resilience-drills.md), drills 4 to 7); the rest follows from the circuit breakers
described in [Dead letters](dead-letters.md#circuit-breakers).

| Dependency | What customers see | What keeps working | Alert |
|---|---|---|---|
| Redis | nothing, except slower reads (cache misses go to the database); `/health/ready` answers 503 | catalogue, product pages, campaigns, checkout (about 50 ms to 200 ms per read in the drill); rate limits count per api process | no dedicated alert yet (readiness 503 and `SlowRequests`) |
| RabbitMQ | nothing at once; emails, notifications and other side effects arrive late | every request, including writes: events wait as `PENDING` rows in the outbox | `BrokerDown`, `OutboxStuck`, `QueueWithoutConsumers` |
| Postgres | reads answered from cache still work; everything else answers 503 with `Retry-After: 5` | cached catalogue, categories and campaigns; sessions that need no query | `HighErrorRate`, `SlowRequests` |
| Brevo (email) | nothing; emails are late | everything; the email breaker opens and email messages wait a minute at a time | `CircuitBreakerOpen`, `QueueBacklog` |
| Paystack | paying fails with a clear "try again" (the breaker fails fast); orders already paid are unaffected | browsing, carts, orders, and confirming payments that Paystack has already told us about | `CircuitBreakerOpen` |
| Temporal | scheduled jobs and workflows pause; customers see nothing | the request path `WorkflowFailures`, `BackgroundProgramNotRunning` |

## Redis down

1. Confirm: `docker ps | grep redis` (or the host's Redis status); `/api/v1/health/ready` answers 503 with Redis failing.
2. Do nothing to the api. It answers from the database; cache calls are cut off after 1.5 s
   (`REDIS_COMMAND_TIMEOUT_MS`) and skipped while the connection is not ready.
3. Restore Redis. The api reconnects by itself within seconds; readiness returns to 200. The cache is cold
   afterwards: the first reads are slower, and the cache warm-up job refills the hot keys (about 90 s in development).
4. If Redis lost its data, claimed vouchers' 24-hour holds and in-flight one-time codes are gone: shoppers
   request a new code; held vouchers are re-claimed. Nothing in Postgres is affected.

## RabbitMQ down

1. Confirm: `BrokerDown` or `OutboxStuck` firing; `docker logs nuts-dev-events` shows
   "Outbox relay is paused because RabbitMQ is unavailable".
2. Do nothing to the api: requests keep working and every event stays `PENDING` in `outbox_events` (checked in the
   drill with a login and a cart change while the broker was stopped).
3. Restore RabbitMQ. The events program reconnects with a backoff of up to about 35 s, rebinds its consumers
   and the relay publishes the waiting events; the drill's pending row was `PUBLISHED` on the next pass.
4. Verify: `npm run outbox -- list` shows nothing dead and the `PENDING` count falls to 0. If the broker lost its
   queues, restarting the events program recreates them (the topology is declared on connect).
5. Consumers ignore duplicates (`processed_events`), so a replay after the outage is safe.

## Postgres down

1. Confirm: `/health/ready` 503; error rate up; the api log shows connection errors.
2. Customers get 503 with `Retry-After: 5` for anything that needs the database (never a 400 or 500 that looks like a bug).
   Public reads that are cached keep answering.
3. Restore Postgres. The pool reconnects by itself; readiness returns to 200 within seconds of the database being healthy.
4. If data was lost or corrupted, follow [Backup and restore](backup-and-restore.md). Do not restart the api in a loop
   while the database is down: it only adds connection attempts.
5. `DB_POOL_TIMEOUT` (default 5 s) bounds how long a request waits for a connection before it answers 503;
   a local `.env` created earlier may still say 15.

## Brevo (email) down

1. Confirm: `nuts_circuit_breaker_state{dependency="email"}` is 2, or `QueueBacklog` fires for the email queue.
2. Do nothing. Email messages hitting the open breaker wait a minute and retry without using up retries, so the
   dead-letter queue does not fill. Orders, payments and notifications in the app are unaffected.
3. After Brevo returns the breaker probes after 30 s, closes, and the queue drains. Check `npm run dlq -- list`;
   anything dead is replayed per [Dead letters](dead-letters.md).
4. If the provider key was revoked (a 4xx), the breaker stays closed and messages go to the DLQ: rotate the key
   ([Secrets](../secrets-and-pii.md)) and replay the queue.

## Paystack down

1. Confirm: breaker state 2 for Paystack; paying shows "try again" to shoppers.
2. Do nothing to the api. Orders already created keep their unpaid payment row; shoppers retry from the order page
   (initialising a payment is idempotent and returns the stored link).
3. The breaker probes after 10 s and closes when Paystack answers. Payments that completed at Paystack during the
   outage are confirmed by the webhook, or by the verification job, when the link is back; check
   `npm run dlq -- list` for the webhook queue before and after.
4. Never mark an order paid by hand; let the webhook or `verifyByReference` do it.

## A bad migration

1. Stop the rollout: nothing may start new api instances on a schema the code does not match.
2. Decide: forward-fix (preferred: a new migration that corrects the change, reviewed and applied by the single
   migration job) or restore from the pre-release backup. Redeploying older code does not reverse a migration.
3. Take a backup first if there is none from the last hour (`npm run db:restore-drill` shows the procedure and proves it works).
4. Apply the fix with `npm run migrate:deploy` against the target (never `migrate:dev` on a shared database), then
   verify `/health/ready` and a few reads and writes.
5. Record what happened in the release record. Write the check that would have caught it (a migration test or a
   staging step) before closing the incident.
