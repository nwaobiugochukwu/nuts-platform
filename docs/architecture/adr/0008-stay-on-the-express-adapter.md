# ADR 0008: Stay on NestJS's Express adapter

- **Status:** Accepted
- **Date:** 2026-12-05
- **Owners:** Platform
- **Related code:** `apps/api/src/main.ts`, `apps/api/src/modules/security/middleware/`, `apps/api/src/modules/auth/`, `apps/api/src/modules/upload/`

## Context

NestJS is a framework that runs on an HTTP adapter, Express by default or Fastify through `@nestjs/platform-fastify`. Fastify is often quoted as faster, and the question was whether to switch.

A benchmark on 5 December 2026 ran the same Nest 11 app on each adapter with the same helmet, gzip and cookie middleware, one process each, 32 concurrent connections, on the development machine while the rest of the stack was running:

| Route | Express | Fastify |
|---|---|---|
| Trivial JSON reply | about 900 requests per second | about 1,800 |
| Cached 11 KB shelf (12 product cards, gzipped) | 642 to 683 | 873 to 895 |
| The same shelf after an 8 ms simulated database wait | 680 to 744 | 813 to 919 |

That is roughly twice the throughput on a trivial reply and 25 to 35% more on a realistic response, about 0.3 ms per request. The figures are indicative, not a rigorous benchmark.

The API depends on Express directly: 34 source files import Express types, and the CSRF, bot-detection, security-header, payment-IP, request-context, maintenance and metrics middleware, cookie-based sign-in, the payment webhook's raw body, image uploads (`multer`), the live notification stream and the Swagger setup all rely on it.

## Decision

Keep the Express adapter. Do not port to Fastify.

## Alternatives considered

| Option | Benefits | Costs and risks | Why selected or rejected |
|---|---|---|---|
| Stay on Express | No change, no risk to the security and payment layers | Gives up about 30% more requests per CPU | **Selected.** A real request spends 10 to 40 ms in the database, the cache and our own code; the adapter is about 0.3 ms of it |
| Switch to Fastify | About 30% more throughput per CPU | A multi-day port of security-critical code (CSRF, bot detection, cookie auth, webhook raw body and IP check, uploads, streams), with the risk of subtle security regressions | Rejected: the cost and risk are far larger than a gain nobody can feel at this scale |
| Scale out (more copies) | Capacity without touching code | Needs a second host, which the project does not have | Not needed now; the same answer if one CPU ever becomes the limit |

## Consequences

Capacity per CPU is about 30% lower than it could be. Speed work goes into the places that actually cost time: queries, caching, payloads and how the web app fetches and draws data (roadmap phases A and B).

## Validation and revisit trigger

The decision is the owner's and is closed. It would be reopened only by the owner, for example if load tests show a single CPU is the limit and adding copies is not possible. The benchmark can be repeated from the figures above: the same app, middleware and routes on each adapter.
