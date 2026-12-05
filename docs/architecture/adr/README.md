# Architecture Decision Records

This directory records consequential architecture choices and their validation history. Use an ADR when a choice affects multiple domains, data ownership, security, operational reliability, or a long-lived interface.

## Decisions

- [ADR 0001: Modular monolith with enforced layering](0001-modular-monolith-and-enforced-layering.md) — accepted.
- [ADR 0002: Hub-consolidated fulfillment with distance-priced, tracked delivery in Lagos](0002-hub-consolidated-fulfillment-and-lagos-delivery.md) — accepted, not yet implemented.
- [ADR 0003: Independent processes under PM2, an asynchronous audit pipeline and Temporal for durable workflows](0003-process-model-audit-pipeline-and-durable-workflows.md) — proposed, not yet implemented.
- [ADR 0004: Operational safety and environment parity](0004-operational-safety-and-environment-parity.md) — accepted; implemented on the release branch, not yet merged or deployed.
- [ADR 0009: The platform runs on the developer's machine only](0009-local-development-only.md) — accepted; no hosted environment yet, deployment files removed.
- [ADR 0010: State changes and their consequences are connected by events](0010-fully-event-driven.md) — accepted; atomic outbox, one queue per consumer, idempotent consumers, Temporal for waiting and schedules.
- [ADR 0008: Stay on NestJS's Express adapter](0008-stay-on-the-express-adapter.md) — accepted; measured about 30% more throughput on Fastify, not worth porting the security and payment layers.

The [template](0000-template.md) is available for new decisions.

## Writing and lifecycle

- Record the context, constraints, decision, alternatives, consequences, and validation/revisit trigger.
- Use `Proposed` while the choice is under review, `Accepted` after the decision, and `Superseded` or `Deprecated` when it no longer governs the system.
- Link the ADR from the owning domain, platform, or scaling guide once it is relevant to implementation.
- Keep implementation status in the source-of-truth guide; an ADR records why a decision was made, not every detail of current behavior.
- [ADR 0005: Code layout, naming, and database naming](0005-code-layout-naming-and-database-naming.md) — accepted; domain modules with standard folders, fixed file kinds, one alias, enforced by the architecture check; database naming rule for new tables.
- [ADR 0007: The event backbone: envelope, naming, publishing and queues](0007-event-backbone-envelope-naming-and-queues.md) — accepted; one envelope, `<aggregate>.<fact>` names, `ctx.publish` in the transaction, one queue per consumer bound to exact keys.
- [ADR 0006: Outbox retry, ordering, and who owns the relay](0006-outbox-retry-ordering-and-relay-ownership.md) — accepted; backoff and a dead status, consumers tolerate any order and duplicates, the worker role owns the relay.
