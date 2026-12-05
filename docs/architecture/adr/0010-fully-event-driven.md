# ADR 0010: State changes and their consequences are connected by events

- **Status:** Accepted
- **Date:** 2026-12-05
- **Owners:** Platform
- **Related code:** `apps/api/src/infrastructure/messaging/`, `apps/api/src/infrastructure/database/transaction-runner.service.ts`, `apps/api/src/infrastructure/workflows/`
- **Related decisions:** [ADR 0003](0003-process-model-audit-pipeline-and-durable-workflows.md), [ADR 0006](0006-outbox-retry-ordering-and-relay-ownership.md), [ADR 0007](0007-event-backbone-envelope-naming-and-queues.md)

## Context

An order, a payment, a refund or a cancellation changes one thing and has many consequences: emails, notifications, analytics, cache clearing, stock restoration, rating totals, referral rewards, audit entries. Doing them inline in the request makes requests slow and fragile (an email provider outage must not fail a checkout) and spreads the rules across modules. Doing them from a separate publish after the commit can lose them (the process dies between the two) or send them for a change that rolled back.

## Decision

The platform is event-driven end to end:

1. A state change writes its event in the same database transaction (`ctx.publish` through the transaction runner into the outbox). The change and its event commit together or not at all.
2. A relay publishes outbox rows to one RabbitMQ topic exchange; there is one queue per consumer, bound to exact event names. The relay is the only publisher.
3. Consumers do the consequences. Each is idempotent (`processed_events`), retries in tiers (10 s, 1 min, 10 min) and then dead-letters for a person to replay.
4. Work that must wait, survive restarts or run on a schedule is a Temporal workflow or schedule, not a timer in a process. The three programs (api, events, workflows) can be started, restarted and scaled independently.
5. Checkout is the exception that keeps correctness local: it re-prices and re-checks stock inside its own transaction, so a stale display never changes what a customer is charged.

## Alternatives considered

| Option | Benefits | Costs and risks | Why selected or rejected |
|---|---|---|---|
| Inline calls in the request | Simple to follow, immediate | Slow, fragile, rules spread across modules | Rejected |
| Publish after commit | Fewer moving parts than an outbox | A crash between commit and publish loses the event; a rollback after publish sends a false one | Rejected |
| Outbox plus topic exchange plus idempotent consumers | Atomic, replayable, each consequence isolated | More infrastructure (37 queues for 32 consumers: one main queue each, three shared retry queues and the dead-letter queue) and eventual consistency | **Selected** |
| A second scheduler or `@Cron` in the api | Familiar | Two places to own time, double runs with several copies | Rejected: Temporal schedules only |

## Consequences

- The system is eventually consistent. Customers can see a stale shelf or a late email for seconds, never a wrong charge, a lost order or a duplicated side effect. Support and runbooks assume this ([Dead letters](../../operations/runbooks/dead-letters.md), [Dependency outages](../../operations/runbooks/dependency-outages.md)).
- A broker outage delays consequences but never blocks a request: events wait in the outbox (verified in drill 5).
- Every new consequence is a new consumer with its own queue, tests and dead-letter handling; the layout rules and architecture checks enforce where it lives.

## Validation and revisit trigger

Verified by the resilience drills (broker stopped under traffic, two copies of the consumers, worker restart mid-workflow). Shared retry queues (roadmap 7.9) already keep the queue count at one per consumer plus four.
