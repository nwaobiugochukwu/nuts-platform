# Fully event-driven design

The target for NUTS: every state change is a fact published through the outbox, and everything that reacts to it (email, notifications, cache, search, analytics, Temporal workflows) is a consumer. This page is the working catalog for that migration. It extends [ADR 0007](adr/0007-event-backbone-envelope-naming-and-queues.md) and the catalog in [event-driven-and-resilience-audit.md](event-driven-and-resilience-audit.md) section 5.

Local development only: nothing here assumes hosting.

## Rules

- A state change anyone else cares about is a past-tense fact `<aggregate>.<fact>`, appended to the outbox in the **same transaction** (`ctx.publish`). No post-commit `.catch(() => undefined)` publishes.
- Services never call email, push, notification, cache invalidation, search indexing or Temporal. They commit state and publish the fact.
- Each consumer owns one queue bound to exact keys (no wildcards), with retry, DLQ and idempotency by `eventId`.
- Inside one database transaction a service may still update its own aggregate and call a domain method of another module. Cross-module side effects and money movements are consumers.
- Temporal workflows are started and signalled by trigger consumers reacting to events, and end by publishing an event. A workflow never talks to email or notifications directly.
- Redis pub/sub is used only for live SSE fan-out of in-app notifications, never for business events.

## Vocabulary

| Thing | Meaning | Example |
|---|---|---|
| Event | A fact that already happened | `order.placed` |
| Command | A request to one handler | `email.dispatch`, `workflow.start` |
| Consumer | One quick reaction to one event, on its own queue | send the confirmation email on `payment.confirmed` |
| Workflow | A long-running process with timers and signals that survives restarts | expire an unpaid order after 30 minutes |
| Cron / schedule | Plain housekeeping on a clock | purge old rows |

## Event catalog (138 events: 84 declared in `domain-events.constants.ts`, 54 new)

At the time of writing only 30 of the 84 declared events were referenced in code; 52 were never published. `new` marks events that do not exist yet. (The per-area lists below were rebuilt from the audit summary; the Stage 2 recount is authoritative if it differs by one.)

| Area | Declared | New |
|---|---|---|
| Identity | `user.registered`, `user.otp_requested` (stays synchronous: the code must not enter the outbox), `user.password_reset_requested`, `user.password_changed`, `user.login_from_new_device`, `user.suspended`, `user.reactivated`, `user.deletion_requested`, `user.deleted` | `user.profile_updated`, `user.deactivated`, `user.anonymised`, `user.data_export_requested`, `user.data_export_ready`, `user.email_unsubscribed`, `user.consent_changed` |
| Vendors | `vendor.registered`, `.approved`, `.rejected`, `.verified`, `.deactivated`, `.reactivated`, `.followed`, `.unfollowed`, `.weekly_summary_ready`, `.earnings_available` | `vendor.profile_updated`, `vendor.deleted` |
| Catalog | `product.created`, `.updated`, `.published`, `.unpublished`, `.deleted`, `.price_changed`, `.low_stock_detected`, `.out_of_stock`, `.restocked`; `category.changed`; `review.created`, `.updated`, `.deleted`; `image.uploaded`, `.processed` | `product.variant_added`, `.variant_changed`, `.variant_removed`; `stock.adjusted`, `.reserved`, `.released`; `category.created`, `.deleted`; `review.moderated`; `image.deleted` |
| Cart | `cart.abandoned`, `cart.checked_out` | `cart.cleared`, `cart.reminder_sent` |
| Orders | `order.placed`, `.paid`, `.processing`, `.shipped`, `.delivered`, `.cancelled`, `.expired` | `order.confirmed`, `.refund_pending`, `.refunded`, `.shipping_address_changed` |
| Payments | `payment.initiated`, `.confirmed`, `.failed`, `.refund_requested`, `.refunded`, `.refund_failed`, `.reconciliation_needed`, `.webhook_received` | `payment.webhook_processed`, `.webhook_failed`, `.refund_processing` |
| Wallets | `wallet.credited`, `.debited`; `payout.requested`, `.processed`, `.failed` | none |
| Promotions | `discount.created`, `.activated`, `.expired`, `.used`; `voucher.claimed` | `discount.updated`, `.deactivated`, `.deleted`, `.usage_released`; `voucher.released`, `.claim_expired` |
| Referrals | `referral.code_applied`, `referral.reward_credited` | none |
| Staff and admin | none | `staff.created`, `staff.status_changed`, `admin.setup_completed` |
| Notifications | `push.delivery_failed` | `notification.requested`, `.preferences_changed`; `push.subscription_added`, `.subscription_removed` |
| Shopper activity | `shopper.product_viewed`, `.searched`, `.store_viewed`, `.cart_item_added`, `.cart_item_removed`, `.wishlist_item_added`, `.wishlist_item_removed`, `.shelf_item_seen`, `.shelf_item_clicked`, `.shelf_item_dismissed`, `.category_viewed` | `shopper.history_claimed` |
| Platform | `announcement.published`, `.scheduled`; `platform.config_changed`; `audit.recorded` | `announcement.drafted`, `.updated`, `.rescheduled`, `.failed`, `.archived`; `cache.flushed`; `search.index_rebuilt` |
| Security | `security.bot_blocked`, `.rate_limited`, `.suspicious_activity` | `security.account_locked`, `.token_reuse_detected` |
| Operations | `dlq.message_dead_lettered`, `outbox.event_dead` | `outbox.event_stalled`, `workflow.failed`, `workflow.stalled` |

Features that do not exist yet keep their events declared but unused until built: payouts (`payout.*`), data export, review moderation, image processing.

## Workflows (Temporal)

| Workflow | Started by | Signals | Ends by emitting | Queue |
|---|---|---|---|---|
| orderPaymentExpiry | `order.placed` | `order.paid`, `order.cancelled` stop it | `order.expired` | nuts-payments |
| refundReconcile | `payment.refund_requested` | `payment.refunded` / `payment.refund_failed` | `payment.reconciliation_needed` after 25 polls (refund state `NEEDS_ATTENTION`) | nuts-payments |
| announcementPublish | `announcement.scheduled` | `announcement.rescheduled` replaces the timer, `announcement.archived` cancels | `announcement.published` or `announcement.failed` | nuts-comms |
| cartRecovery | `shopper.cart_item_added` | `shopper.cart_item_removed`, `cart.checked_out`, `cart.cleared` | `cart.abandoned` | nuts-lifecycle |
| accountDeletion | `user.deactivated`, `user.deletion_requested` | `user.reactivated` cancels | `user.anonymised`, then `user.deleted` | nuts-lifecycle |
| paymentVerification (new) | `payment.initiated` | `payment.confirmed` / `payment.failed` | `payment.reconciliation_needed` if unresolved | nuts-payments |
| dataExport (new, needs the feature) | `user.data_export_requested` | none | `user.data_export_ready` | nuts-lifecycle |
| payout (new, needs the feature) | `payout.requested` | none | `payout.processed` / `payout.failed` | nuts-payments |
| Schedules | Temporal Schedule | none | `vendor.weekly_summary_ready`, `discount.expired` | nuts-comms / nuts-lifecycle |

Temporal Schedules also replace the housekeeping crons (retention purges, outbox prune, processed-event cleanup, claim cleanup, abandoned-cart purge).

## Consumers and process groups

Unsplit names: `events` (RabbitMQ consumers) and `workflows` (Temporal workers); split by prefixing a domain.

| Group | Consumers (new in bold) |
|---|---|
| `payments-events` | payment-webhook, order-confirmation-email, **wallet-ledger**, **refund-events**, triggers for order-payment-expiry, refund-reconcile, payment-verification (**new**), payout (**new**) |
| `orders-events` | order-events, referral-reward, **stock-release**, **voucher-release** |
| `notifications-events` | email, notifications, user-emails, vendor-follow, wishlist-alerts, **user-lifecycle**, **vendor-lifecycle**, **wallet-events**, **announcement-fanout**, **cart-events**, **security-alerts**, triggers for announcement-publish, cart-recovery, account-deletion, data-export |
| `catalog-events` | inventory, low-stock, review-aggregate, **cache-invalidation**, **search-index** |
| `analytics-events` | tracking, **analytics-projections** |
| `platform-events` | audit, workflow-start, **ops-alerts** |

37 consumers: 15 existing plus 22 new (8 of the new ones are workflow triggers).

## Decisions taken

- `order.paid` is emitted at payment settlement; `order.processing` then means an explicit later move to PROCESSING. Existing consumers are re-bound.
- System expiry emits `order.expired` instead of `order.cancelled`; stock-release, voucher-release and order-events bind both keys.
- Wallet money moves in the `wallet-ledger` consumer (ordered, idempotent by the unique ledger guards), not inline.
- High-volume security events (`bot_blocked`, `rate_limited`) are published directly and aggregated, like shopper activity.
- Process-local caches get a per-process exclusive queue for `platform.config_changed`.

## Gaps this migration closes

1. No `order.placed`: checkout creates the order, then starts the expiry workflow directly.
2. All workflow starts and signals are direct Temporal calls.
3. The refund lifecycle has no domain events.
4. The wallet ledger (12 writes) has no events and is called inline.
5. Notifications are sent inline, and some jobs and activities publish straight to queues.
6. Product price, low-stock and restock events are published after commit with errors swallowed.
7. User and vendor lifecycle changes publish nothing.
8. Announcements have no events and deliver inside the service.
9. Stock movements publish nothing.
10. 47 inline cache invalidations across 20 files and 8 in-process emits instead of a cache-invalidation consumer.

## Build order

1. The backbone: envelope, naming rule, publishing through the transaction runner, queue-per-consumer wiring, removal of dead constants.
2. Move each area onto it, money first: payments and refunds, orders, wallets, then users, vendors, announcements, stock, catalog, promotions, security.
3. Cache invalidation and search indexing as consumers.
4. Workflow trigger consumers; workflows start and stop from events; schedules replace crons.
5. The process split and renames.
