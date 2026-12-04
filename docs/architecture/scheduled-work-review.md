# Scheduled work review

> **Naming note (history).** This document was written before Stage 5a of the event-driven migration. Its process names are historical: `queue-worker` is now `events`, `workflow-worker` is now `workflows`, and the `scheduler` process no longer exists (all cron jobs are Temporal Schedules run by `workflows`). Current names: [Processes and monitoring](../operations/processes-and-monitoring.md#naming).

Date: 2026-11-28. Every scheduled task in the API, what it does, whether it should stay a cron, become an event, or wait for a Temporal workflow, and why. Evidence is the code on `development`; nothing here was load-tested.

**Rule used:** a cron is right for housekeeping that is fine running late and is safe to repeat (deleting old rows). Work that belongs to one business object and has a deadline (expire *this* order after 30 minutes, remind *this* cart after 2 hours, publish *this* announcement at 09:00) is a timer for that object: a delayed event or, better, a Temporal timer, because it needs to survive restarts, be visible per object, and be cancelled when the object changes.

**Update (Stage 4c-2):** the `@Cron` decorators are gone. Each task below is a Temporal Schedule (`job:<name>`) that starts `scheduledJobWorkflow`, and runs in the workflow-worker; the list, cron expressions and timezones are `SCHEDULED_JOBS`, see [event-driven-design.md](event-driven-design.md#scheduled-jobs-on-temporal-schedules-stage-4c-2). The tasks keep their distributed lock, so overlapping runs are still impossible. The table names below are the old cron names; where a name changed (for example `processed-events-retention` is now `processed-event-cleanup`, and the analytics, recommendation and recent-view retention tasks are one `activity-retention` job) the schedule id is the new one.

All tasks held a distributed lock, so a second instance, or `all` next to `scheduler`, could not run them twice.

## Stay as they are: plain housekeeping

| Task | Schedule | What it does |
|---|---|---|
| `notification-retention-cleanup` | daily 00:00 | deletes old notifications |
| `analytics-event-retention` | daily 03:40 | deletes old product views and marketplace events |
| `recommendation-events-retention` | daily 03:25 | deletes old recommendation events |
| `recent-product-view-retention` | daily 03:00 | trims the recently viewed list |
| `outbox-published-retention-cleanup` | daily 03:00 | deletes published outbox rows after 90 days |
| `processed-events-retention` | daily 03:50 | forgets processed-message records after 14 days |
| `webhook-inbox-retention` | daily 03:55 | deletes processed webhooks after 30 days |
| `voucher-claim-cleanup` | daily 04:00 | releases expired voucher claims |
| `abandoned-cart-purge` | daily 00:00 | deletes carts untouched for 30 days |
| `outbox-stalled-event-alert` | every 5 minutes | logs an alert for dead or stuck outbox rows |
| `vendor-weekly-summary` | weekly | builds and sends each vendor's summary; a schedule by nature |
| `outbox relay poll` | every 10 s | the guarantee behind the wake-on-commit; stays a poll |

## Waits for Temporal (phase 8): a deadline per business object

| Task | Today | Becomes | Why not now |
|---|---|---|---|
| `unpaid-orders-expiration` (W1) | polls for unpaid orders past the limit | a timer started when the order is placed; cancelled when it is paid | a delayed message now would be thrown away when Temporal arrives |
| `abandoned-cart-reminder` (W7) | scans carts that went quiet | a timer per cart, reset by activity | same |
| `announcement scheduled publish` (W6) | polls every minute for due announcements | a timer at `scheduledAt` | same; the delivery itself (below) is already sound |
| `payment refund reconcile` (W2) | polls pending refunds every 5 minutes | a workflow per refund that polls Paystack with backoff until a terminal state | money: done once, as a workflow |
| `user-account-cleanup` (W8) | daily scan for accounts to delete | a deletion workflow with a grace period | needs the deletion policy (phase 7.6) first |

## Candidates for events, not yet built

| Task | Why it is a candidate | Why it is not built |
|---|---|---|
| `wishlist-price-and-restock-alerts` (was every 15 minutes) | scanned all wishlist rows to find price drops and restocks (finding H19) | **Done in Stage 3f-1, job deleted:** `product.price_changed` and `product.restocked` are published with the change and the wishlist-alerts consumer reacts (chunked, time-boxed; see [event-driven-design.md](event-driven-design.md)) |
| `low-stock-alert` (was daily) | scanned products below a threshold | **Done in Stage 3f-1, job deleted:** `product.low_stock_detected` is published with the stock change, and a checkout (`stock.reserved`) is judged by the same single rule; the low-stock consumer notifies the vendor |

## Verified, no change needed: announcement delivery (finding E12)

`deliver` in the announcements service sends in chunks of 200 recipients, walking users by id (no offset scan), and stamps a lease after each chunk. A scheduled announcement is claimed with a conditional update (`SCHEDULED` to `PUBLISHING`), so two instances cannot both take it; if the process dies mid-delivery the 15-minute lease expires and the next minute's run takes it over and continues. Each recipient's notification has the key `announcement:<id>:<role>:<recipient>`, so repeating a chunk creates nothing twice. It runs in the `scheduler` role, not through the queue, and that is enough: it is chunked, resumable, exclusive and idempotent.
