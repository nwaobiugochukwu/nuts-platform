# ADR 0009: The platform runs on the developer's machine only

- **Status:** Accepted
- **Date:** 2026-12-05
- **Owners:** Platform
- **Related code:** `docker/docker-compose.yml`, `docker/docker-compose.db.yml`, `scripts/dev.mjs`, `docs/operations/local-development.md`

## Context

The project was set up to deploy to a hosting provider (a Render blueprint, a deploy workflow and a deployment guide were written). The owner decided there will be no hosted environment for now: the system is built, tested and judged on the development machine, and a host is chosen only when it is time to launch.

Keeping deployment files for a host nobody uses costs attention and goes stale: it lists settings that no longer match the code and suggests a procedure that was never exercised.

## Decision

The only supported environment is the local one: Docker for Postgres, Redis, RabbitMQ, Temporal, Prometheus and Grafana; the api, events and workflows programs and the web app under one process manager; one `npm run dev` command that starts them in order.

The Render blueprint, the deployment guide and the deploy workflow were removed. Compose files stay, because they are how the local stack runs. Production-shaped settings (secure cookies, strict CORS, no demo data) stay in the code and are selected by environment variables, so a future host needs configuration and a pipeline, not a code change.

## Alternatives considered

| Option | Benefits | Costs and risks | Why selected or rejected |
|---|---|---|---|
| Local only | No hosting cost or stale deployment docs; every drill (failures, restores) can be run safely | Nothing is proven under real network and hardware conditions | **Selected** for this stage |
| Keep a staging host | Closer to production | Cost, secrets to manage, a deploy path to maintain before the product needs one | Rejected for now |
| Keep the unused deploy files "for later" | Saves writing them again | They drift from the code and mislead | Rejected: git history keeps them |

## Consequences

- Everything that needs a host is listed as work for later (a pipeline, TLS, a managed database, backups on the host, a log destination). The runbooks say so where it matters.
- Load, chaos and restore drills run against the local stack and are recorded with their date. Results are indicative, not capacity promises.
- The old public demo link in the README still points at a service that is not maintained and should be taken down by its owner.

## Validation and revisit trigger

Revisit when the owner picks a host or a launch date. The first step then is a staging environment built from the same Compose images and the same environment variables, with the drills in `docs/operations/runbooks/resilience-drills.md` repeated on it.
