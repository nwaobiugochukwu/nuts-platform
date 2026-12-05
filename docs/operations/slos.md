# Service level objectives

What "healthy enough" means for the platform, measured from the metrics it already exports. The ratios are
Prometheus recording rules in `ops/prometheus/slo.yml` (loaded by the local Prometheus); the alerts that
page on them are in the same file and in `ops/prometheus/alerts.yml`. The latency classes and their budgets
are in [API latency budgets](../architecture/api-latency-budgets.md).

An objective is a target for "good events divided by all events" over a window. The **error budget** is what
is left over: a 99.5% target allows 0.5% of requests to fail before the objective is missed.

## The objectives

| Objective | Target | Ratio (recording rule) | Alert when missed |
|---|---|---|---|
| Availability: requests not failing with 5xx | 99.5% over 30 days | `slo:api_availability:ratio_rate5m` and `..._rate1h` | `AvailabilityBudgetBurning` (below 99% over both the last hour and 5 minutes), `HighErrorRate` (above 5% for 5 minutes) |
| Speed: requests answered in 1 s or less | 99% | `slo:api_latency:ratio_rate5m` | `SlowRequests` (p95 above 1.5 s) |
| Catalogue reads in 250 ms or less | 95% | `slo:catalogue_latency:ratio_rate5m` | `CatalogueReadsSlow` (p95 above 0.3 s per route) |
| Events start within a minute of being queued | 95% | `slo:event_delivery:ratio_rate5m` | `EventDeliverySlow`, `QueueBacklog` |
| Events are not dead-lettered | 99.9% | `slo:event_success:ratio_rate1h` | `ConsumerDeadLettering`, `DeadLetterQueueNotEmpty` |
| Page experience (largest paint, interaction, layout shift) | p75 within the "good" limits of 2.5 s, 200 ms and 0.1 | `nuts_web_vital_ms` panels in Grafana | judged on the dashboard, not paged |

Local numbers on 5 December 2026 (a quiet development stack): availability 100%, speed 100%, catalogue 100%,
event success 100%. They mean little at this traffic; the targets are what a real launch is held to.

## How the alerts are tuned

- Every rate-based alert also requires a minimum request rate, so a quiet system never pages on one failed request.
- `AvailabilityBudgetBurning` needs the one-hour and the five-minute ratio to be bad together: the hour proves it
  is not a blip, the five minutes proves it has not already recovered.
- Latency alerts look at the 95th percentile per route, ten minutes at a time, so one cold request does not page.
- Warnings (`severity: warning`) are for the next working hour; `critical` is for now.

## When an objective is missed

1. Open the Grafana overview (http://localhost:3030) and find the row that moved: errors, latency by route, queues, consumers.
2. Match it to a runbook: [Dependency outages](runbooks/dependency-outages.md) for a down dependency,
   [Dead letters](runbooks/dead-letters.md) for failed events, `npm run db:slow-queries` for a slow statement.
3. If the budget for the window is spent, stop shipping risky changes until it recovers; fix the cause first.
4. After an incident, change the alert or the runbook that was late or wrong.

## Revisiting the targets

The targets are starting points chosen for a single local stack, not measurements of a real audience. Revisit them
after the first period of real traffic, and after the load tests in the testing phase give a measured capacity.
