# Operations

This directory documents production operations that can be established from repository configuration. Host-specific commands must be supplied by the actual hosting environment; the repository's image-publishing workflow does not perform a host rollout.

## Runbooks

- [Running and testing locally](local-development.md) — start the stack, what changed and how to check it, PM2 roles, Temporal, dead letters.
- [Processes, health and monitoring](processes-and-monitoring.md) — API roles under PM2, health endpoints, Prometheus metrics and alerts.
- [Temporal (durable workflows)](temporal.md) — client, worker, outbox-started workflows, local setup and production guidance (foundation only).
- [Audit trail](audit-trail.md) — asynchronous audit pipeline, `@Audit`, critical events in transactions.
- [Data retention](data-retention-policy.md) — what is kept, for how long, and what removes it.
- [Secrets and personal data](secrets-and-pii.md) — every secret, where it is used, how to rotate it, and what stays out of logs.
- [Dead letters and failed events](runbooks/dead-letters.md) — outbox dead rows, the dead-letter queue, how retries work, alerts and replay.
- [Release and recovery](runbooks/release-and-recovery.md) — repository-backed release flow, checks, and recovery boundaries.
- [Backup and restore](runbooks/backup-and-restore.md) — take a backup of the development database, prove it restores, and bring it back; what it does not cover.
- [Browser checks](runbooks/browser-checks.md) — the things only a browser can confirm (about 30 minutes): sign-in and push, the product page, scrolling, search, checkout, the split screens and Grafana.
- [Resilience drills](runbooks/resilience-drills.md) — restart Temporal or the worker mid-workflow, run two copies of the consumers, stop Redis, RabbitMQ or Postgres under traffic, kill the api; how to repeat them and the last results.
- [Dependency outages](runbooks/dependency-outages.md) — what customers see and what to do when Redis, RabbitMQ, Postgres, Brevo, Paystack or a migration goes wrong.
- [Stock ledger](runbooks/stock-ledger.md) — how stock numbers are kept explainable, the nightly check and its alerts, how to fix a mismatch.
- [Service level objectives](slos.md) — the targets, the recording rules behind them, how alerts are tuned and what to do when one is missed.

## Current automation and known gaps

- CI runs the repository quality gates defined in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml).
- There is no deploy workflow: NUTS runs on the developer's machine, and the only automation is the CI quality gates above.
- The production Compose profile runs a migration job before the API service. The host must provide its environment, TLS files, secrets, and service lifecycle.
- The repository does not currently contain a host-specific backup/restore procedure, a production incident escalation matrix, or a complete operator procedure for replaying failed outbox/broker messages. Those require the selected host/provider and operational ownership.

Do not treat this index as evidence that those external procedures are already configured.
