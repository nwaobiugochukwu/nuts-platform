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
| Event | A fact that already happened | `order.placed` | live, outbox | **order-payment-expiry-trigger (running)**, **cart-recovery-trigger (running)**, analytics-projections |
| `order.paid` | live, outbox | **order-payment-expiry-trigger (running)**, **wallet-ledger (running)**, **order-events (running)**, analytics-projections |
| `order.processing` | live, outbox | order-events |
| `order.shipped` | live, outbox | order-events |
| `order.delivered` | live, outbox | order-events, referral-reward, **wallet-ledger (running)** |
| `order.cancelled` | live, outbox | order-events, **stock-release (running)**, **voucher-release (running)** |
| `order.expired` | live, outbox | order-events, **stock-release (running)**, **voucher-release (running)** |
| `order.confirmed` | live, outbox | analytics-projections |
| `order.refund_pending` | live, outbox | analytics-projections |
| `order.refunded` | live, outbox | **stock-release (running)**, **voucher-release (running)**, analytics-projections |
| `order.shipping_address_changed` | live, outbox | analytics-projections |

### Payments

| Event | Status | Consumers |
|---|---|---|
| `payment.initiated` | live, outbox | **payment-verification-trigger (running, Stage 4c-1)**, analytics-projections |
| `payment.confirmed` | live, outbox | order-confirmation-email, order-events, **payment-verification-trigger (running, Stage 4c-1)**, analytics-projections |
| `payment.failed` | live, outbox | order-events, **payment-verification-trigger (running, Stage 4c-1)**, **voucher-release (running)** |
| `payment.refund_requested` | live, outbox | **refund-reconcile-trigger (running)**, analytics-projections |
| `payment.refunded` | live, outbox | **refund-events (running)**, **wallet-ledger (running)** |
| `payment.refund_failed` | live, outbox | **refund-events (running)** |
| `payment.reconciliation_needed` | live, outbox | **refund-events (running)**, ops-alerts, audit |
| `payment.webhook_received` | live, outbox | payment-webhook |
| `payment.webhook_processed` | live, outbox | analytics-projections |
| `payment.webhook_failed` | live, outbox | **ops-alerts (running)** |
| `payment.refund_processing` | live, outbox | analytics-projections |

### Wallets

| Event | Status | Consumers |
|---|---|---|
| `wallet.credited` | live, outbox | **wallet-events (running)**, audit |
| `wallet.debited` | live, outbox | **wallet-events (running)**, audit |
| `vendor.earnings_available` | live, outbox | **wallet-events (running)** |
| `payout.requested` | planned | payout-trigger, wallet-events, audit |
| `payout.processed` | planned | wallet-events |
| `payout.failed` | planned | wallet-events, ops-alerts |

### Catalog and stock

| Event | Status | Consumers |
|---|---|---|
| `product.created`, `product.updated`, `product.published`, `product.unpublished`, `product.deleted` | live, outbox | **cache-invalidation (running)** |
| `product.price_changed` | live, outbox | **wishlist-alerts (running)**, **cache-invalidation (running)**, analytics-projections (planned) |
| `product.low_stock_detected` | live, outbox | **low-stock (running)** |
| `product.out_of_stock` | live, outbox | audit-trail (planned) |
| `product.restocked` | live, outbox | **wishlist-alerts (running)** |
| `product.variant_added`, `product.variant_changed`, `product.variant_removed` | live, outbox | **cache-invalidation (running)** |
| `stock.adjusted` | live, outbox | **cache-invalidation (running)** |
| `stock.reserved` | live, outbox | **low-stock (running)**, analytics-projections (planned) |
| `stock.released` | live, outbox | **cache-invalidation (running)**, analytics-projections (planned) |
| `category.created`, `category.changed`, `category.deleted` | live, outbox | **cache-invalidation (running)** |
| `image.deleted` | live, outbox | **cache-invalidation (running)** |
| `review.created` | live, outbox | review-aggregate |

### Promotions

| Event | Status | Consumers |
|---|---|---|
| `discount.created` | live, outbox | **cache-invalidation (running)**, audit-trail |
| `discount.updated` | live, outbox | **cache-invalidation (running)**, audit-trail |
| `discount.activated` | live, outbox | **cache-invalidation (running)**, audit-trail |
| `discount.deactivated` | live, outbox | **cache-invalidation (running)**, audit-trail |
| `discount.deleted` | live, outbox | **cache-invalidation (running)**, audit-trail |
| `discount.expired` | planned | cache-invalidation |
| `discount.used` | live, outbox | analytics-projections |
| `discount.usage_released` | live, outbox | analytics-projections |
| `voucher.claimed` | live, outbox | analytics-projections |
| `voucher.released` | live, outbox | audit-trail |
| `voucher.claim_expired` | live, outbox | audit-trail |

### Referrals

| Event | Status | Consumers |
|---|---|---|
| `referral.code_applied` | live, outbox | audit-trail |
| `referral.reward_credited` | live, outbox | order-events |

### Staff and admin

| Event | Status | Consumers |
|---|---|---|
| `staff.created` | live, outbox | audit-trail |
| `staff.status_changed` | live, outbox | audit-trail |
| `admin.setup_completed` | live, outbox | audit-trail |

### Notifications

| Event | Status | Consumers |
|---|---|---|
| `push.delivery_failed` | live, outbox | audit-trail |
| `notification.requested` | planned | notifications |
| `notification.preferences_changed` | live, outbox | audit-trail |
| `push.subscription_added` | live, outbox | audit-trail |
| `push.subscription_removed` | live, outbox | audit-trail |

### Shopper activity

| Event | Status | Consumers |
|---|---|---|
| `shopper.product_viewed` | live, direct (can be lost) | tracking, analytics-projections |
| `shopper.searched` | live, direct (can be lost) | tracking, analytics-projections |
| `shopper.store_viewed` | live, direct (can be lost) | tracking, analytics-projections |
| `shopper.cart_item_added` | live, direct (can be lost) | tracking, analytics-projections |
| `shopper.cart_item_removed` | live, direct (can be lost) | tracking, analytics-projections |
| `shopper.wishlist_item_added` | live, direct (can be lost) | tracking, analytics-projections |
| `shopper.wishlist_item_removed` | live, direct (can be lost) | tracking, analytics-projections |
| `shopper.shelf_item_seen` | live, direct (can be lost) | tracking, analytics-projections |
| `shopper.shelf_item_clicked` | live, direct (can be lost) | tracking, analytics-projections |
| `shopper.shelf_item_dismissed` | live, direct (can be lost) | tracking, analytics-projections |
| `shopper.category_viewed` | live, direct (can be lost) | tracking, analytics-projections |
| `shopper.history_claimed` | planned | tracking |

### Platform

| Event | Status | Consumers |
|---|---|---|
| `announcement.published` | live, outbox | **announcement-fanout (running)** |
| `announcement.scheduled` | live, outbox | **announcement-publish-trigger (running, Stage 4a)** |
| `announcement.drafted` | live, outbox | audit-trail |
| `announcement.updated` | live, outbox | audit-trail |
| `announcement.rescheduled` | live, outbox | **announcement-publish-trigger (running, Stage 4a)** |
| `announcement.failed` | live, outbox | **ops-alerts (running)** |
| `announcement.archived` | live, outbox | **announcement-publish-trigger (running, Stage 4a)** |
| `platform.config_changed` | live, outbox | audit-trail |
| `audit.recorded` | planned | audit |
| `cache.flushed` | live, outbox | audit-trail |
| `search.index_rebuilt` | planned | audit |

### Security

| Event | Status | Consumers |
|---|---|---|
| `security.bot_blocked` | planned | security-alerts |
| `security.rate_limited` | planned | security-alerts |
| `security.suspicious_activity` | planned | security-alerts |
| `security.account_locked` | live, outbox | **security-alerts (running)**, audit-trail |
| `security.token_reuse_detected` | live, outbox | **security-alerts (running)**, audit-trail |

### Operations

| Event | Status | Consumers |
|---|---|---|
| `dlq.message_dead_lettered` | live, outbox | **ops-alerts (running)** |
| `outbox.event_dead` | live, outbox | **ops-alerts (running)** |
| `outbox.event_stalled` | live, outbox | **ops-alerts (running)** |
| `workflow.failed` | live, outbox | **ops-alerts (running, Stage 4b)** |
| `workflow.stalled` | planned | ops-alerts |

Features that do not exist yet keep their events declared but unused until built: payouts (`payout.*`), data export, review moderation, image processing.

## Publishing events

- Inside a transaction: `ctx.publish({ type, aggregate, payload })` on the `TransactionContext`. The event name decides the payload type (`EventPayloads` in `event-catalog.types.ts`), so a wrong payload does not compile.
- Without a transaction (a job, a consumer, a workflow activity): `OutboxService.publishStandalone(...)`, which writes one outbox row atomically and wakes the relay, with the same retries and dead-lettering as every other event.
- Never `rabbitmq.publish(...)` for a domain event.

## Enforcement

`node scripts/check-architecture.mjs` rule **api:7** fails on any `rabbitmq.publish(...)` outside `infrastructure/messaging`. Today's direct publishes are listed in `API_DIRECT_PUBLISH_ALLOWED` with their exact count and the reason; the count must match exactly, so the list can only shrink as each area moves to `ctx.publish` or `publishStandalone` in Stage 3. Current offenders: `vendor-summary.job` (2), `audit-log.service` and the shopper `tracking-publisher.service` (direct by design).

## Workflows (Temporal)

| Workflow | Started by | Signals | Ends by emitting | Queue | Status |
|---|---|---|---|---|---|
| orderPaymentExpiry | `order.placed` | `order.paid`, `order.cancelled` stop it | `order.expired` | nuts-payments | trigger running (4a): `order.placed` starts, `order.paid` signals; cancelled/refunded not needed |
| refundReconcile | `payment.refund_requested` | `payment.refunded` / `payment.refund_failed` | `payment.reconciliation_needed` after 25 polls (refund state `NEEDS_ATTENTION`) | nuts-payments | trigger running (4a): start only; the workflow polls the provider itself |
| announcementPublish | `announcement.scheduled` | `announcement.rescheduled` replaces the timer, `announcement.archived` cancels | `announcement.published` or `announcement.failed` | nuts-comms | trigger running (4a): scheduled starts, rescheduled terminates and restarts, archived terminates |
| cartRecovery | `shopper.cart_item_added` | `shopper.cart_item_removed`, `cart.checked_out`, `cart.cleared` | `cart.abandoned` | nuts-lifecycle | trigger running (4a): `shopper.cart_item_added/removed` signal-with-start; `cart.cleared` and `order.placed` close it; `cart.abandoned` is live (Stage 4b, published by the reminder activity); `cart.checked_out` still planned |
| accountDeletion | `user.deactivated`, `user.deletion_requested` | `user.reactivated` cancels | `user.anonymised`, then `user.deleted` | nuts-lifecycle | trigger running (4a): `user.deactivated` (self-service only) starts, `user.reactivated` signals; `user.deletion_requested` is not a trigger |
| paymentVerification (new) | `payment.initiated` | `payment.confirmed` / `payment.failed` | `payment.reconciliation_needed` (kind `charge`) if unresolved | nuts-payments | running (4c-1): see Stage 4c-1 below |
| dataExport (new, needs the feature) | `user.data_export_requested` | none | `user.data_export_ready` | nuts-lifecycle | planned |
| payout (new, needs the feature) | `payout.requested` | none | `payout.processed` / `payout.failed` | nuts-payments | planned |
| scheduledJobWorkflow | Temporal Schedule `job:<name>` | none | `vendor.weekly_summary_ready` (from the vendor summary job); `discount.expired` is still planned | nuts-default / nuts-comms | running (4c-2): see Stage 4c-2 below |

Temporal Schedules replace every `@Cron` job (retention purges, outbox prune and stalled report, processed-event cleanup, claim cleanup, abandoned-cart purge, vendor summary); see Stage 4c-2.

## Consumers and process groups

Unsplit names: `events` (RabbitMQ consumers) and `workflows` (Temporal workers); split by prefixing a domain.

| Group | Consumers (new in bold) |
|---|---|
| `payments-events` | payment-webhook, order-confirmation-email, **wallet-ledger**, **refund-events**, triggers for order-payment-expiry, refund-reconcile, payment-verification (**new**), payout (**new**) |
| `orders-events` | order-events, referral-reward, **stock-release**, **voucher-release** |
| `notifications-events` | email, notifications, user-emails, vendor-follow, wishlist-alerts, **user-lifecycle**, **vendor-lifecycle**, **wallet-events**, **announcement-fanout**, **cart-events**, **security-alerts**, triggers for announcement-publish, cart-recovery, account-deletion, data-export |
| `catalog-events` | inventory, low-stock, wishlist-alerts (also listed under notifications), review-aggregate, **cache-invalidation** (running; `search-index` is not needed, see Stage 3g-1) |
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

1. ~~No `order.placed`.~~ Done in Stage 3b: checkout publishes it in its transaction (the expiry workflow is started by the order-payment-expiry-trigger consumer since Stage 4a).
2. All workflow starts and signals are direct Temporal calls.
3. ~~The refund lifecycle has no domain events.~~ Done in Stage 3a: see below.
4. ~~The wallet ledger has no events and is called inline.~~ Done in Stage 3c: see below.
5. Notifications are sent inline, and some jobs and activities publish straight to queues. (Payments, refunds, orders, vendor earnings, the vendor lifecycle emails and the low-stock email: done in Stage 3a to 3f-1.)
6. ~~Product price, low-stock and restock events are published after commit with errors swallowed.~~ Done in Stage 3f-1: see below.
7. ~~User and vendor lifecycle changes publish nothing.~~ Done in Stage 3d: see below.
8. ~~Announcements have no events and deliver inside the service.~~ Done in Stage 3e: see below.
9. ~~Stock movements publish nothing.~~ Done in Stage 3f-1: see below.
10. ~~47 inline cache invalidations across 20 files instead of a cache-invalidation consumer.~~ Done in Stage 3g-1 for every call whose state change publishes a live outbox event (the rest stay inline, listed below). 8 in-process emits remain.

## Build order

1. The backbone: envelope, naming rule, publishing through the transaction runner, queue-per-consumer wiring, removal of dead constants.
2. Move each area onto it, money first: payments and refunds, orders, wallets, then users, vendors, announcements, stock, catalog, promotions, security.
3. Cache invalidation and search indexing as consumers.
4. ~~Workflow trigger consumers; workflows start and stop from events~~ Done in Stage 4a (below; schedules replacing crons come later).
5. The process split and renames.

## Stage 3a: payments and refunds (done)

Published through the outbox in the same transaction as the state change (a rollback publishes nothing):

- `payment.initiated`: when the Paystack checkout link and reference are stored.
- `payment.confirmed` / `payment.failed`: on settlement, and now also when Paystack reports the charge failed or the amount does not match (`failPending`; a mismatch uses the generic reason "The payment could not be verified." so amounts are never shown to the customer).
- `payment.webhook_received` (inbox), `payment.webhook_processed` (once the stored webhook is applied) and `payment.webhook_failed` (one per failed attempt, with the attempt count; the queue retries it).
- The refund lifecycle: `payment.refund_requested` and `order.refund_pending` (the claim transaction), `payment.refund_processing` (the provider accepted it: local state PENDING or PROCESSING), `payment.refunded` and `order.refunded` (settlement), `payment.refund_failed` (the order is restored), and `payment.reconciliation_needed`.

**`payment.reconciliation_needed` and refund state `NEEDS_ATTENTION`.** `PaymentRefundsService.markNeedsAttention(refundId)` moves a still-open refund to NEEDS_ATTENTION with the reason in `lastError` and publishes the event in one transaction. The refund workflow calls it when it reaches the 25-poll limit (it used to log and end quietly), and the same event is published when Paystack itself flags a refund `needs-attention`. The admin-visible state is the refund status plus an in-app notice to every active admin.

**New consumer `refund-events`** (queue `q.nuts.refund-events`, `modules/payments/consumers/refund-events.consumer.ts`, group `payments-events`). It binds exactly `payment.refunded`, `payment.refund_failed` and `payment.reconciliation_needed`, is idempotent by event id, retried and dead-lettered like the other consumers, and queues `notification.dispatch` commands in one transaction:

- `payment.refunded`: the customer's "Refund processed" notice (same wording, link and dedupe key as before).
- `payment.refund_failed`: every active admin ("Refund failed").
- `payment.reconciliation_needed`: every active admin ("A refund needs attention"), deduplicated per refund and admin.

**Alert hook (for the `ops-alerts` consumer in a later stage).** `payment.reconciliation_needed` is the signal to alert on. Until that consumer exists, admins see it as an in-app notice and as a refund in NEEDS_ATTENTION. `payment.webhook_failed` with `attempts >= 3` is the equivalent signal for a webhook that will dead-letter.

**What was removed.** Payment confirmation no longer queues its own customer, vendor and admin notices: the existing `order-events` consumer already sends the same six notices with identical dedupe keys (pinned by `payment-notification-parity.spec.ts`). The refund settlement no longer queues the customer notice itself.

**Published ahead of their consumers.** `payment.initiated`, `payment.refund_requested`, `payment.refund_processing`, `payment.webhook_processed`, `payment.webhook_failed`, `order.refund_pending` and `order.refunded` have only planned consumers. RabbitMQ drops an event no queue is bound to, and the outbox row is kept, so nothing breaks; the consumers arrive in later stages. The catalog test allows this only when every listed consumer is still planned.

`refund-events` deliberately does not bind `order.refund_pending` / `order.refunded` (the payment events carry the same fact, so binding both would notify twice) or `payment.refund_requested` / `payment.refund_processing` (no notice is wanted today).

## Stage 3b: the orders lifecycle (done)

Published through the outbox in the same transaction as the state change (a rollback publishes nothing):

- `order.placed`: the checkout transaction, next to the order, its lines, the payment row and the stock deduction. A replayed (idempotent) checkout publishes nothing.
- `order.paid`: payment settlement, when the payment becomes SUCCESS and the order moves PENDING to PROCESSING. Payment confirmation no longer publishes `order.processing`.
- `order.confirmed`, `order.processing`, `order.shipped`, `order.delivered`, `order.cancelled`: every status change in `OrderStatusService.transition`. `order.processing` therefore means a later explicit move to PROCESSING. `order.cancelled` carries `previousStatus`. `REFUND_PENDING` and `REFUNDED` are still published by the refund workflow (Stage 3a), not by `transition`.
- `order.expired`: system expiry (`OrdersService.cancelExpiredPendingOrder`, called by the Temporal activity). It is published instead of `order.cancelled`.
- `order.shipping_address_changed`: `OrdersService.updateShippingMine`, in the same transaction as the address update.

The status events are published for every order, including one whose customer account was deleted (the customer fields are then null): stock and vouchers must still be handed back. The notice consumers skip such an order, as they never saw one before.

**New consumers** (group `orders-events`, files in `modules/orders/consumers/`), each on its own queue with exact bindings, retry and DLQ, idempotent by event id:

| Consumer | Queue | Binds | Does |
|---|---|---|---|
| `stock-release` | `q.nuts.stock-release` | `order.cancelled`, `order.expired`, `order.refunded` | Restores the order's stock with `restoreOrderStock`. The order's `stockRestored` flag is claimed with a conditional update in the same transaction, so the stock goes back exactly once however many events arrive. |
| `voucher-release` | `q.nuts.voucher-release` | `order.cancelled`, `order.expired`, `order.refunded`, `payment.failed` | `releaseDiscountUsage` (idempotent: the usage row is the key). A failed payment cannot be retried (initialisation needs a PENDING payment), so releasing at `payment.failed` cannot let a retry reuse the discount unpaid. |

**Removed inline work.** `OrderStatusService.transition` no longer restores stock, releases the discount or queues the customer notice; the refund settlement no longer restores stock or releases the discount. `OrderEventNotificationsService` no longer calls `rabbitmq.publish` for `email.dispatch`: the email command is written to the outbox (with the direct-send fallback if the outbox table is unavailable), and its api:7 allowlist entry is gone.

**`order-events` consumer.** Binds `order.paid`, `order.processing`, `order.shipped`, `order.delivered`, `order.cancelled`, `order.expired`, `payment.confirmed`, `payment.failed` and `referral.reward_credited`. `order.paid` and `order.processing` send the same customer, vendor and admin "order confirmed" notices (they never both fire for one order); the "payment received" notices stay with `payment.confirmed`, so no dedupe key is shared. `order.expired` sends the same cancellation email and notice an expired order produced as `order.cancelled`. `order.confirmed` and `order.shipping_address_changed` are not bound by `order-events`: no notice is sent for them today. `notifications/tests/order-status-notification-parity.spec.ts` pins recipients, wording and dedupe keys.

**Correctness fixes.** Expiry no longer swallows errors: `cancelExpiredPendingOrder` returns false only when the order is no longer pending (or already paid) and rethrows everything else, so Temporal retries. Stock is deducted at checkout, so every status an order can be cancelled from holds it: `STOCK_RESTORE_FROM_STATUSES` now includes CONFIRMED. The shipping address can be changed in PENDING, CONFIRMED and PROCESSING only (not SHIPPED, DELIVERED, CANCELLED, REFUND_PENDING or REFUNDED), and the body is validated by `UpdateShippingAddressDto` (a missing or empty address is a 400).

**Customer-visible differences.** The "Order Shipped" and "Order Delivered" in-app notices keep the wording and link the inline notice used (`/order/<id>`); they used to race the consumer's "Order shipped"/"Order delivered" with `#tracking` links under one dedupe key, and the inline one normally won.

## Stage 3c: wallets and vendor earnings (done)

- **Money moves in one place.** The `wallet-ledger` consumer (queue `q.nuts.wallet-ledger`, prefetch 1, so one message at a time, in order) reacts to `order.paid` (credit the vendor's pending earnings, `SALE`), `order.delivered` (settle pending into available, `COMMISSION`) and `payment.refunded` (reverse pending, `REFUND`). The inline calls in payment confirmation, the order status change and the refund settlement are gone, as is the wallet dependency of those services.
- **Idempotent twice over.** The event id is de-duplicated, and the ledger row is written before any balance moves, so a repeat hits the once-only ledger index (a unique violation) and the consumer treats that as "already applied". The vendor wallet row is created when missing.
- **Events from the ledger.** The wallet service's own ledger transactions publish `wallet.credited` (SALE and COMMISSION), `vendor.earnings_available` (settlement) and `wallet.debited` (REFUND), with amounts as decimal strings, the currency, the reason, the order and the balances after. They commit or roll back with the ledger row. `payout.*` stay declared and unused (no payout feature exists).
- **Vendor notices.** The `wallet-events` consumer (queue `q.nuts.wallet-events`) tells the vendor when a sale is credited to pending, when earnings become available, and when a refund reverses them. There was no inline vendor earnings notice before, so these are new; each is queued as a `notification.dispatch` command with a dedupe key built from the order.
- **A GET never writes.** `GET /vendors/wallet` returns the stored wallet, or zeros when none exists. The old path that recomputed every order item with floats and overwrote balances without ledger rows is removed. `WalletService.reconcileVendorWallet(vendorId)` is the admin and script tool that rebuilds missing ledger entries from paid, delivered and refunded orders through the normal ledger methods (Decimal, once-only guards, idempotent, announces nothing). It has no route.
- **Behaviour changes to confirm.** (1) The refund reversal now reverses what was credited at payment (`SALE` rows). The old inline code looked for `COMMISSION` rows, which only exist after delivery, so a refund before delivery reversed nothing and the vendor kept the earnings in pending. (2) A refund of an order whose earnings were already settled to available is not reversed from pending (the old code would have failed the refund transaction); it is logged for a manual adjustment. (3) Money now moves a moment after the commit, not inside it; a failed ledger move retries and ends in the dead-letter queue instead of rolling back the payment or the status change.


## Stage 3d: users and vendors (done)

Published through the outbox in the same transaction as the state change (a rollback publishes nothing):

| Event | Where |
|---|---|
| `user.profile_updated` | `UsersService.update` (field names only, never values) |
| `user.deactivated` | self deactivation (grace period starts), and admin soft delete (grace already over) |
| `user.reactivated` | `via` SELF (login-time reactivation), ADMIN (unsuspend), SUSPENSION_EXPIRED (login after a timed suspension ended) |
| `user.suspended` | `adminSuspend`, in the same transaction as the session revocation |
| `user.deletion_requested` | `DELETE /users/delete` and admin soft delete |
| `user.anonymised`, `user.deleted` | `deleteSingleAccount` and the no-history self delete |
| `vendor.registered` | local and Google vendor registration |
| `vendor.approved`, `vendor.verified`, `vendor.deactivated`, `vendor.reactivated` | admin moderation (only when the flag really changes); the vendor's own deactivate and reactivate |
| `vendor.profile_updated`, `vendor.deleted` | vendor self service and admin delete |

`user.otp_requested` and `user.password_reset_requested` stay never published. `vendor.rejected` is declared and bound but nothing publishes it: there is no rejection flow.

**Account deletion.** `UsersService.deleteSingleAccount` (the Temporal activity) returns false only when the account is gone or active again; every other error is rethrown so Temporal retries. It anonymises the account (personal fields cleared, email freed as `deleted-<id>@anonymised.invalid`, sessions revoked, tokens cleared, push subscriptions, addresses and known devices removed). With orders, carts, payments or wallet history the row is kept, orders and payments keep a null `userId`, and carts are removed; with none the row is deleted. A restricted record found at delete time (for example a voucher usage) falls back to the kept row. `user.anonymised` then `user.deleted` (`rowRemoved` says whether the row went) are published in that transaction.

**Consumers** (group `notifications-events`, `modules/notifications/consumers/`):

- `vendor-lifecycle` (`q.nuts.vendor-lifecycle`): binds the six vendor lifecycle events; `vendor.registered` sends the application-received email and `vendor.approved` the approval email (same recipient, store name and merchant name as the inline calls, which are removed).
- `user-lifecycle` (`q.nuts.user-lifecycle`): binds `user.deactivated`, `user.suspended`, `user.reactivated`, `user.deletion_requested`, `user.anonymised`. The code sent no email or notice for any of these, so it only records the transition; a notice is added here later.

Cache invalidation moved to the cache-invalidation consumer in Stage 3g-1.

## Announcements (Stage 3e)

The admin service commits each state change and publishes its fact in the same transaction: `announcement.drafted`, `announcement.updated`, `announcement.scheduled`, `announcement.rescheduled` (scheduling a row that was already scheduled), `announcement.archived`, `announcement.published` and `announcement.failed`. Payloads carry the announcement id, audience, the acting admin id and, where relevant, `scheduledAt` as an ISO string.

**The bug this fixes.** The Temporal activity called `deliverScheduled`, which only delivered a row that was already PUBLISHING; the cron that moved SCHEDULED to PUBLISHING had been deleted, so a scheduled announcement never sent. `deliverScheduled(id)` now claims the row atomically (conditional update: SCHEDULED and due becomes PUBLISHING with `processingAt` set) and publishes `announcement.published` in that transaction. A second claim finds nothing to update and does nothing; a row that is PUBLISHED, ARCHIVED, drafted again or not yet due is left alone; a PUBLISHING row whose lease (15 minutes) expired is published again, so a Temporal retry recovers a stalled delivery. Errors are no longer swallowed into FAILED, so Temporal retries them. "Publish now" claims DRAFT, SCHEDULED or FAILED the same way and publishes the same event; nothing delivers inline and no `void` task survives a restart.

**Consumer** (group `notifications-events`, `modules/notifications/consumers/`): `announcement-fanout` (`q.nuts.announcement-fanout`, prefetch 1) binds exactly `announcement.published`. It notifies the audience in chunks of 200 with the per-recipient dedupe key `announcement:<id>:<role>:<userId>`. It is resumable: the cursor is the highest recipient already notified, so a retry or a re-claimed lease continues where it stopped, and a repeated chunk inserts nothing. When the audience is exhausted the row becomes PUBLISHED with its recipient count. A transient error is rethrown (queue retry, then dead letter). Only a failure a retry cannot fix (retired audience, destination not allowed) marks the row FAILED and publishes `announcement.failed` in one transaction.

**Time box (continuation).** One run is limited to `FANOUT_TIME_BUDGET_MS` (20 s, below the 30 s queue handler timeout, which races a handler but does not cancel it). The clock is checked between chunks, and every run completes at least one chunk. When the budget is spent the run stops (the last chunk already persisted the cursor) and, in one transaction that also renews the lease, publishes a continuation: `announcement.published` with `trigger: 'continuation'` and an optional `continuation: { resumeAfter, sequence }` (backwards compatible; other producers omit it). The current message then succeeds, so a continuation is never a failed attempt and does not burn retries toward the dead-letter queue. The row stays PUBLISHING until the last chunk, then becomes PUBLISHED as before. `resumeAfter` is informational: the consumer always re-derives the cursor from the notifications. A duplicate or redelivered continuation is harmless (a no-op once PUBLISHED, otherwise it resumes from the cursor), and overlapping runs cannot double-notify because of the per-recipient dedupe keys; no lock is taken.

**Not done here (done in Stage 4a, see below).** The scheduling timer was started directly by the service after commit (`announcementPublishWorkflow`, id `announcement:<id>`), so rescheduling or archiving does not move or cancel the old timer yet. The planned `announcement-publish-trigger` consumer will react to `announcement.scheduled`, `announcement.rescheduled` and `announcement.archived`. Until then the old timer fires at the original time: it is a safe no-op if the row was moved later or archived, but a row rescheduled to a later time is not delivered at the new time (the workflow id is reused), which the trigger consumer will fix.

## Catalog and stock (Stage 3f-1)

**Published in the transaction.** Products, variants, categories and stock now publish with `ctx.publish` in the transaction that changes them (`product.create/update/deactivate/reactivate/delete/restore`, the variant methods, the category methods, `product.update-stock`, `inventory.apply-adjustment`). Create and update of a product, and the creation of its initial variants, are now one transaction (a duplicate variant option set is skipped before the insert, because a failed statement would abort the transaction). `product.published` and `product.unpublished` are published when `isActive` really changes (update, deactivate, reactivate, restore); `product.deleted` for the permanent delete; `image.deleted` for each product image row an update replaces (no code path deletes uploaded files yet). `stock.reserved` is published per checkout line (with the order id) next to `order.placed`; `stock.released` per restored line in the stock-release transaction; `stock.adjusted` on every manual, product-update or inventory-command change. Price changes publish `product.price_changed` with decimal strings.

**What this fixes.** Low-stock, restocked and price-changed used to be published after commit with `.catch(() => undefined)`: a failed publish lost the alert forever. They are now appended to the outbox in the stock-changing transaction, so they exist if and only if the change does.

**One low-stock rule** (`modules/products/utils/low-stock.util.ts`). An item is low when `0 < stock <= threshold`, inclusive, where the threshold is the product's own `lowStockThreshold` (a variant uses its product's) and `LOW_STOCK.THRESHOLD` (5) when that is not a positive whole number. Zero is out of stock, not low. Before, alerts used `< 5`, vendor analytics `<= 5` with a hardcoded 5, and the column was ignored. A stock change publishes at most one of: `product.low_stock_detected` (stock fell to or into the low range), `product.out_of_stock` (fell to zero), `product.restocked` (rose from zero). A rise within the low range alerts nobody.

**Consumers.** `low-stock` (`q.nuts.product-alerts`) now binds `product.low_stock_detected` and `stock.reserved`. A sale leaves a product low or sold out without any adjustment, which is the case the removed daily scan covered, so `stock.reserved` is judged by the same rule and the finding is published as `product.low_stock_detected` or `product.out_of_stock` in one transaction. The vendor gets the same in-app notice and email as before, once per `LOW_STOCK.DUPLICATE_WINDOW_HOURS` (Redis key per product or variant); the email is an `email.dispatch` command in the outbox (api:7 entries gone). `wishlist-alerts` (`q.nuts.wishlist-alerts`, binds `product.price_changed` and `product.restocked`) reads the envelope and skips a redelivered event by id.

**Wishlist alerts are chunked and time-boxed.** A product with thousands of wishlisters (the dev data has 6,500, measured about 140 s with two awaits per row) cannot be handled inside the 30 s handler timeout. A run reads wishlist rows in id order, `WISHLIST_CHUNK_SIZE` (500) at a time; creates each chunk's notifications with at most `WISHLIST_CONCURRENCY` (20) in flight; and moves the chunk's snapshots forward with one `updateMany` guarded by `lastObservedAt <= the newest value read`. After `WISHLIST_TIME_BUDGET_MS` (20 s) it publishes the same event again with `continuation: { resumeAfter, sequence }` in one transaction and succeeds, so a continuation never burns a retry. Other consumers of these two events (cache-invalidation, analytics-projections, when built) must ignore events that carry `continuation`. Idempotency: the event id; the existing per-row dedupe key `wishlist:<row>:<price-drop|restocked>:<snapshot>`; and rows whose snapshot already shows the new price (or an in-stock figure) are not selected again, so a retry after a partial run cannot notify twice under a fresh key. A restock alert is no longer sent if the product sold out again since, and a restocked variant concerns shoppers who saved that variant or the product as a whole.

**Removed.** `LowStockJob` (daily scan), `WishlistAlertsJob` (15-minute scan of every wishlist row), their specs and registrations, `LOW_STOCK.CRON_SCHEDULE` and the `PRODUCT_EVENTS_ENABLED` flag (dual mode is gone: the consumers are the only path).

**Still planned.** `analytics-projections` for these events. `cache-invalidation` is built (Stage 3g-1); `search-index` is not needed.

## Promotions, cart, referrals, security and staff (Stage 3f-2)

**Published in the transaction that changes the state** (a rollback publishes nothing):

| Event | Where |
|---|---|
| `discount.created`, `discount.updated`, `discount.activated`, `discount.deactivated`, `discount.deleted` | `DiscountCodeManagementService` (admin and vendor). `discount.updated` carries the changed field names only; an update that flips `isActive` also publishes `discount.activated` or `discount.deactivated` |
| `discount.used` | `DiscountCodeService.recordUsage`, joining the checkout transaction as a nested unit (`parent`), so `order-checkout.service` is untouched |
| `discount.usage_released`, `voucher.released` (reason `ORDER_RELEASED`) | the `voucher-release` consumer's release transaction, once per redemption actually released (a repeat releases nothing and announces nothing). `releaseDiscountUsage` now returns what it released |
| `voucher.claimed`, `voucher.released` (reason `USER`) | `VoucherClaimsService.claim` and `.release` |
| `voucher.claim_expired` | `VoucherClaimsService.purgeStale` (the daily cleanup cron stays): the rows are deleted and the fact for each claim that lapsed unused (still ACTIVE) is written in one transaction per batch |
| `cart.cleared` | `CartService.clearCart`, only when lines were removed |
| `cart.reminder_sent` | the abandoned-cart reminder activity (below) |
| `referral.code_applied` | `ReferralService.createReferralRelationship`, joining the registration transaction (local and Google sign-up); there is no checkout path that applies a code |
| `security.token_reuse_detected` | `RefreshSessionService`, in the transaction that revokes the reused token's session (one device, scope `SESSION`) or every session of the account (scope `ALL_SESSIONS`, the legacy single-token path) |
| `security.account_locked` | `AccountLockService`, via `publishStandalone` (the lock lives in Redis, so there is no database change to commit with; a failed publish is logged and never fails the sign-in) |
| `staff.created`, `staff.status_changed` | `StaffService` (status only when it really changes; the creating admin is now passed from the controller) |
| `admin.setup_completed` | `AdminAuthService.setup`, in the Serializable setup transaction |
| `notification.preferences_changed` | `NotificationPreferencesService.updatePreferences` (field names only) |
| `push.subscription_added`, `push.subscription_removed` | `PushSubscriptionsController` (added only for a new device or one that changed hands) |
| `push.delivery_failed` | `WebPushService`, in the transaction that prunes the dead subscription (410/404 or unsafe endpoint) |
| `platform.config_changed` | `PlatformService.updatePlatformConfig`, in the save transaction (names of changed switches only) |
| `cache.flushed` | `AdminCacheController.invalidateAll`, via `publishStandalone` after the flush (which cannot be rolled back) |

**Abandoned-cart reminder.** The activity no longer calls `rabbitmq.publish` (its api:7 allowlist entry is gone). In one transaction it marks the cart alerted (conditional on not checked out and not already alerted), queues the same reminder email and in-app notice as `email.dispatch` and `notification.dispatch` commands, and publishes `cart.reminder_sent`. A Temporal retry finds the cart marked and sends nothing twice; the old order (queue first, mark after) could remind twice after a crash. The notice now carries the dedupe key `cart-reminder:<cartId>`.

**New consumer** (group `notifications-events`): `security-alerts` (`q.nuts.security-alerts`) binds exactly `security.account_locked` and `security.token_reuse_detected`. It emails and notifies the affected account (lookup by email for a lock, by id for token reuse; shopper, vendor or admin) with the `securityAlerts` category, which preferences cannot switch off, and dedupe keys built from the event id. A lock for an address with no account sends nothing. `user.password_changed` is deliberately not bound: `user-emails` already sends that email.

**Still planned.** `discount.expired` (expiry is evaluated when a code is read or redeemed; no job marks a code expired), `cart.checked_out` (the cart is marked in `order-checkout.service`, which this stage does not edit), `cart.abandoned` (live since Stage 4b), `security.bot_blocked`, `security.rate_limited` and `security.suspicious_activity` (high volume or no detector yet). A new planned consumer name, `audit-trail`, stands for writing these facts to the audit log; the running `audit` consumer only reads the `audit.event` command, so it is not listed on them. The other planned consumers (analytics-projections, cart-recovery-trigger) are unchanged. Cache invalidation moved to the consumer in Stage 3g-1.

## Cache invalidation (Stage 3g-1)

**Consumer.** `cache-invalidation` (`CacheInvalidationConsumer`, `modules/platform/consumers/`, queue `q.nuts.cache-invalidation`, group `catalog-events`, events role only) is bound to 28 exact event names (no wildcards): `product.created/updated/published/unpublished/deleted/price_changed`, `product.variant_added/changed/removed`, `stock.adjusted`, `stock.released`, `image.deleted`, `category.created/changed/deleted`, `vendor.profile_updated/approved/verified/deactivated/reactivated/deleted`, `discount.created/updated/activated/deactivated/deleted`, `order.placed`, `order.paid`. The one table from event and payload to keys is `modules/platform/utils/cache-invalidation-keys.util.ts` (pure, with its spec); it uses only the existing key families. The consumer deletes the exact keys with one `delMany` and each prefix with `delByPattern` (SCAN). Deleting is idempotent, so no processed-event record is kept and a redelivery is harmless. `CacheService` swallows Redis errors (it fails open), which would make a missed deletion look like success, so the consumer fails the message when `isAvailable()` is false (queue retry 10 s, 1 min, 10 min, then the dead-letter queue). A malformed payload is a permanent error.

**Payloads gained optional cache hints** so the consumer can name exact keys: product facts carry `slugs` (old and new when the slug changed) and `vendorStoreSlug`; `stock.adjusted` carries `slug` and `vendorStoreSlug`; vendor facts carry `storeSlug` (`vendor.profile_updated` already had it plus `previousStoreSlug`). Without them the consumer falls back to the broad `product:*` or `vendor:store:*` prefix, so an event queued before this change still clears everything it should.

**Search.** `search-index` is not needed. Search (`modules/search`) is Postgres full-text and trigram queries run on demand (`CatalogIndexSearchService`) plus a Redis query cache (`search:*`, 15 minutes). There is no in-memory or external index to refresh (the Algolia mentions in a DTO description are stale). The cached queries are cleared by `cache-invalidation` (`search:*` on product, category and vendor facts). Until now nothing cleared them on a write, only the admin purge. This is new behaviour and a deliberate one.

### Inventory of the inline calls (before this stage)

| Call site | Clears | Covered by | Now |
|---|---|---|---|
| `ProductsService` create, update, updateStock, deactivate, reactivate, permanentRemove, restore (8 sites, `invalidateProductCaches`) | `product:<slug>`, `product:slug:<slug>`, `product:id:<id>`, `product:list:public:*`, `products:trending:*`, `products:public:*`, `category:*`, `categories:*`, the store's products key | `product.created/updated/published/unpublished/deleted`, `stock.adjusted` | removed |
| `ProductVariantsService` (10 sites, `invalidateVariantCaches`) | `variant:id:<v>`, `variant:product:<p>`, `product:details:<p>`, `product:card:<p>` | `product.variant_added/changed/removed`, `stock.adjusted` (with `variantId`) | removed |
| `CategoriesService` (7 sites, `invalidateCache`) | `category:*` | `category.created/changed/deleted` | removed |
| `VendorsService` update, deactivate, reactivate, delete (4 sites) | `vendor:store:<slug>:v3`, `vendor:store:<slug>:products:v3` (old and new slug on update) | `vendor.profile_updated/deactivated/reactivated/deleted` | removed |
| `AdminVendorsService` (2 sites, `invalidateVendorCaches`) | the two store keys, `vendors:public:*`, `products:public:*` | `vendor.approved/verified/deactivated/reactivated/deleted` | removed |
| `DiscountCodeManagementService` (5 sites, `purgeDiscountCache`) | `discounts:platform-promos:v3`, `discounts:*` | `discount.created/updated/activated/deactivated/deleted` | removed |
| `OrderCheckoutService` (cart, `FirstOrderEligibilityService.invalidate`) | `user:cart:v3:<u>`, `user:has-prior-orders:<u>` | `order.placed` | removed (`invalidate` deleted) |
| `PaymentConfirmationService` (cart) | `user:cart:v3:<u>` | `order.paid` (published in the same condition) | removed |
| `ReviewsService` create, delete (2 sites) | `product:reviews:<p>`, `product:reviews:<p>:v2` | `review.created`, `review.deleted`, through the existing `review-aggregate` consumer, which clears the list after it recomputes the rating summary the list carries (the inline clear came before the recompute) | removed |

**Kept inline, event missing or not usable** (the invalidation is not dropped):

| Call site | Clears | Why it stays |
|---|---|---|
| `WishlistService.invalidateCache` (3 sites) | `user:wishlist:v3:<u>`, `recommendations:*:<u>` | `shopper.wishlist_item_*` is a direct event (it can be lost) and the shopper re-reads at once |
| `CartService.invalidateCartCache` (4 sites) | cart key, recommendations | `shopper.cart_item_*` is direct; the flow re-reads the cart |
| `VendorFollowsService` (2), `PersonalizedFeedService` (2), `ProductViewsService` (1), `RecommendationRefreshService` (1) | `recommendations:*:<identity>` | behavioural signals; their events are direct and the invalidation is the point of the signal |
| `UsersService.invalidateActiveAccountCache` (9 sites) | `user:active:<u>` | account state read by auth on every request: a suspension or deletion must take effect before the request returns, and a consumer outage would leave a suspended account active. Events exist (`user.suspended` and others) |
| `AdminCacheController` (3 endpoints) | categories, products, everything | an administrator's explicit flush that reports how many keys went; `cache.flushed` stays an audit fact |
| `ProductsService.forgetCategoryLookup` | in-process category lookup | process-local memory (below) |
| `AuthSessionService.invalidateSession/AccountStamp`, `TokenService.invalidateRefreshToken` | Redis session and token records | not cache entries (protected `auth:` and `refresh:` prefixes); security state |
| `ReviewAggregateService` | review list keys | already a consumer |

Listed events that cleared nothing inline and have no cache effect now lose `cache-invalidation` from the catalog: `vendor.registered` (an unapproved vendor is not public), `user.profile_updated`, `voucher.claimed/released/claim_expired`, `notification.preferences_changed`, `announcement.drafted/updated`, `platform.config_changed` (the service writes the new value through to Redis itself, there is nothing stale), `cache.flushed`. Where that left a live event with no consumer it now names `audit-trail`, the planned consumer for such facts.

**Process-local caches** (one consumer in one process cannot clear them): the 5-second in-process copy `CacheService` keeps of `product:`, `products:`, `category:`, `categories:`, `vendor:`, `vendors:` entries; `ProductCategoryResolverService.categoryLookupCache` (60 s, cleared by `ProductsService` in its own process, kept); `PlatformService.lastKnown` (a fallback used only when the database cannot be read; it reads through Redis otherwise, so `platform.config_changed` needs nothing). The planned per-process exclusive queue for `platform.config_changed` is not needed.

**Behaviour that is not identical.** (1) Invalidation now happens a few milliseconds after commit, not before the response. (2) The API process's own 5-second copy is no longer cleared by the writing request, so product, category and vendor reads can show the old value for up to 5 seconds after a write (other API instances always could). (3) The `stale:` shadow copy of `wrapStale` entries (store page, store products, public vendor list) was never cleared inline, so after an invalidation the next read still got the stale copy while it revalidated. The consumer clears the shadow together with the primary key. (4) A moderation call that changes nothing (approving an approved vendor, deactivating an inactive product) published nothing and now clears nothing; inline code cleared anyway. A replayed checkout no longer re-clears the cart. (5) Search queries are cleared on catalog writes (new). (6) `stock.released` now clears the by-id product entries (nothing cleared them before). (7) The cart key `user:cart:v3:` is not in `CACHE_KEY_PREFIXES`, so the admin flush-all never cleared carts (unchanged, noted).

## Operations events and ops-alerts (Stage 3g-2)

**Events now live** (delivery `outbox`, aggregates `dlq` and `outbox`): `dlq.message_dead_lettered`, `outbox.event_dead`, `outbox.event_stalled`. `workflow.failed` and `workflow.stalled` stay planned: Stage 4 adds the Temporal hook that publishes them.

| Event | Published by | Payload (no message bodies, no personal data) |
|---|---|---|
| `dlq.message_dead_lettered` | `RabbitMQService.settleFailure`, right after the message is nacked to the dead-letter queue, through a listener that `DlqEventListener` (outbox module) registers; it calls `OutboxService.publishStandalone` | queue, routing key, event type (read from the envelope), message id, retries used, `permanent` or `retries-exhausted`, error name, an error summary with emails, long numbers and token-like strings blanked and cut to 200 characters |
| `outbox.event_dead` | `OutboxRelay.settleFailures`, in the same transaction as the status change to DEAD (`appendEnvelopeRow`, so no dependency on `OutboxService`) | outbox row id, event type, attempts, redacted last error |
| `outbox.event_stalled` | `OutboxRelay.reportStalledEvents` (every 5 minutes), now published as well as logged, at most once per 15 minutes per relay | counts of pending, stuck and dead rows in the sample, oldest age, broker reachable, up to 10 ids with type, status and attempts |

**Safety.** Dead-lettering never waits for or depends on the report: it runs after the nack, is not awaited, and every failure (no listener, a database that is down, a throw) is caught and logged as a warning. **No loops.** The publisher skips messages from `q.nuts.ops-alerts` and ops events; the relay marks an ops event DEAD without publishing another `outbox.event_dead`. A dead row re-appears in the stalled report until it is replayed, which is why that report is throttled.

**Consumer `ops-alerts`** (`OpsAlertsConsumer`, `modules/notifications/consumers/`, queue `q.nuts.ops-alerts`, group `platform-events`, events role only, normal retries then the dead-letter queue) is bound to exactly five events: the three above, `payment.webhook_failed` and `announcement.failed`. `payment.reconciliation_needed` is **not** bound: `refund-events` already notifies the admins about it and would double every notice. For each event it notifies all active admins in-app by queuing `notification.dispatch` commands in one transaction (the path `refund-events` uses), with a dedupe key `OPS_ALERT:<type>:<event id>:ADMIN:<admin id>`; redelivery is also skipped by event id.

**Rate limit.** At most one notice per (event type, key) per 10 minutes, where the key is the queue (dead letter), the event type (dead row), `relay` (stalled), the provider (webhook) or the announcement id. It is a Redis `SET NX EX 600` on `nuts:ops-alert:gate:<type>:<key>`. A repeat inside the window increments `nuts:ops-alert:suppressed:<type>:<key>` (1 hour TTL); the next notice reads and clears it and says how many similar alerts were held back. If sending fails the window is released so the retry still notifies. If Redis is unreachable the notice is sent without the limit (a duplicate beats silence).

**Workflows monitoring.** `BackgroundTarget` gains `workflows`. The `workflows` role writes `nuts:heartbeat:workflows` (it has no consumer capability, so `heartbeatTargets` keys on the role; `all` does not write it; `HeartbeatModule` is now imported by `WorkflowsModule`). `GET /health/background` lists it and reports it as a problem (Stage 4a: always, Temporal is required). `nuts_background_up{target="workflows"}` is always exported. The (since removed) scheduler health message no longer said "unpaid-order cancellation" (that runs in Temporal).

**Not identical.** (1) A DEAD outbox row now also writes one outbox row (the ops event) in its transaction; if that insert fails, the row is not marked DEAD in that attempt and is retried (it was a plain update before). (2) The stalled report adds a database write every 15 minutes while the outbox is unhealthy. (3) `outbox.event_stalled` was declared with a per-event payload (`eventId`, `ageSeconds`); it is now a summary. Nothing used the old shape.

**Still planned.** `workflow.failed` and `workflow.stalled` (Stage 4). The `api:7` allowlist is unchanged: no direct publish was removed.

## Workflow trigger consumers (Stage 4a)

Temporal workflows are now started, signalled and cancelled only by consumers reacting to events. The six direct calls in the services are gone (`order-checkout`, `payment-confirmation`, `payment-refunds`, `admin-announcements`, `users`, `cart`), so the API process no longer depends on Temporal at all: it never opens a Temporal connection. A Temporal outage or a crash can no longer lose a workflow start, because the event stays in the outbox and the queue retries the message. Temporal is strictly required: the on/off environment flag for Temporal is gone and `WorkflowClientService` has no disabled mode (it throws if the connection fails).

| Consumer (class, folder) | Queue | Bound events | Action |
|---|---|---|---|
| `order-payment-expiry-trigger` (`OrderPaymentExpiryTriggerConsumer`, `modules/orders/consumers/`) | `q.nuts.wf-order-payment` | `order.placed`, `order.paid` | `order.placed`: start `orderPaymentExpiryWorkflow`, id `order-payment:<orderId>`, queue `nuts-payments`, args `{orderId, timeoutMs}` (checkout TTL). `order.paid`: signal-with-start `orderPaid` |
| `refund-reconcile-trigger` (`modules/payments/consumers/`) | `q.nuts.wf-refund` | `payment.refund_requested` | start `refundReconcileWorkflow`, id `refund:<refundId>`, queue `nuts-payments` |
| `cart-recovery-trigger` (`modules/cart/consumers/`) | `q.nuts.wf-cart-recovery` | `shopper.cart_item_added`, `shopper.cart_item_removed`, `cart.cleared`, `order.placed` | activity: signal-with-start `cartActivity` on `cartRecoveryWorkflow`, id `cart-recovery:<cartId>`, queue `nuts-lifecycle`; `cart.cleared` and `order.placed`: signal `cartClosed` |
| `account-deletion-trigger` (`modules/users/consumers/`) | `q.nuts.wf-account-deletion` | `user.deactivated`, `user.reactivated` | start `accountDeletionWorkflow`, id `account-deletion:<userId>`, queue `nuts-lifecycle`, grace period from the event; reactivated: signal `accountReactivated` |
| `announcement-publish-trigger` (`modules/announcements/consumers/`) | `q.nuts.wf-announcement` | `announcement.scheduled`, `announcement.rescheduled`, `announcement.archived` | scheduled: start `announcementPublishWorkflow`, id `announcement:<id>`, queue `nuts-comms`, `scheduledAt` from the event; rescheduled: terminate the running workflow then start a new one; archived: terminate |

All five run in the `events` process only (their domain's `*ConsumersModule`, see Stage 5b), use the normal retry delays and the dead-letter queue. `WorkflowClientService` comes from the global `WorkflowModule`. The generic `workflow.start` command (`WorkflowStartConsumer`, queue `q.nuts.workflows`) stays.

**Idempotency.** The workflow id is the business key, so a duplicate start is a no-op and "already started" is success. Where a redelivery after the run finished must also be a no-op the start uses id reuse policy `REJECT_DUPLICATE` (order payment, refund); where a new run after a closed one is legitimate it uses `ALLOW_DUPLICATE` (account deletion after a reactivation and a second deactivation) or `ALLOW_DUPLICATE_FAILED_ONLY` (a scheduled announcement: restart after a termination, not after it published). A signal to a workflow that is not running (finished, or never started) returns success. If Temporal cannot be reached the handler throws, and the queue retries (10 s, 1 min, 10 min, then the dead-letter queue). Nothing is swallowed.

**Fixes the old reschedule bug.** The announcement workflow id was reused, so rescheduling left the first timer in place. `WorkflowClientService` gained `terminate()` and an `idReusePolicy` input; the consumer terminates the old run (a missing one is fine) and starts a new one with the new `scheduledAt`, and archiving terminates the timer. The workflow file is untouched. The queue has prefetch 1 so one announcement's events keep their order.

**Cart recovery signals.** The shopper cart events are published directly (not through the outbox, by design) with the routing key equal to the event name, so the queue binds them like the analytics queue does; their payload already carried `cartId` and `userId` (guest carts have no user and are ignored). `order.placed` gained an optional `cartId` so checkout closes the recovery workflow; before, only clearing the cart did (an empty, checked-out cart is also skipped by the `isCartAbandoned` activity).

**Monitoring.** The `workflows` program is always counted: `GET /health/background` reports it missing as a problem, `nuts_background_up{target="workflows"}` is always exported, and the alerts `BackgroundProgramNotRunning` and `ProgramDown` include it. `WorkflowWorkerNotRunning` and `WorkflowQueueStalled` were removed as redundant (`QueueWithoutConsumers` now covers every work queue, including the workflow ones). In compose the `workflows-prod` service is now in the `prod` and `staging` profiles.

**Behaviour that is not identical.** (1) A workflow now starts a moment after commit, when the relay has published the event, not in the request: the expiry timer therefore starts a few seconds later, and longer if the broker or Temporal is down (the workflow still starts afterwards; before it was lost). (2) The deletion grace period is `graceEndsAt - deactivatedAt` from the event, which equals the old `graceDays` value. (3) A deactivation by an admin (`adminId` set) starts no workflow, as before. (4) `user.reactivated` signals the deletion workflow for every reactivation path, not only the self-service one. (5) `order.paid` signals with start, so a paid signal that arrives before `order.placed` is not lost. (6) The cart activity timestamp is taken when the consumer handles the event.

**Still planned.** `workflow.stalled`, the `data-export` and `payout` triggers (the payment-verification trigger is Stage 4c-1), (Temporal Schedules for the crons are Stage 4c-2).

## Workflow contents and failure reporting (Stage 4b)

Stage 4b tests what the five workflows do and makes their failures visible. No workflow behaviour was added; one was fixed (below).

**Workflow tests.** Each workflow has a `*.workflow.spec.ts` beside it in `infrastructure/workflows/workflows/`, run by `npm run test:workflows` (part of `npm test`). They use Temporal's time-skipping test server with stub activities from `infrastructure/workflows/testing/workflow-test-harness.util.ts`, which records every activity call with the (skipped) clock time it ran at, so the specs assert calls, order and durations, not just completion.

| Workflow | What the specs prove |
|---|---|
| orderPaymentExpiry | `cancelExpiredOrder(orderId)` runs once, after the timeout and not before; an `orderPaid` signal before the deadline means it never runs (even when the clock is then run far past the deadline); a paid signal delivered with the start (signal-with-start) also prevents it. |
| refundReconcile | Polls once per `REFUND_POLL_INTERVAL_MS` (5 minutes, in `refund-reconcile.constants.ts`) until `checkAndSettleRefund` says terminal, then stops; a terminal refund needs one poll and no wait; after `REFUND_MAX_POLLS` (25) polls it calls `isRefundTerminal` (the needs-attention path) exactly once, with no extra wait. |
| announcementPublish | Waits until `scheduledAt`, then calls `publishAnnouncement` once; a past `scheduledAt` publishes at once. |
| cartRecovery | The reminder path (`isCartAbandoned`, then `sendAbandonedCartReminder`) starts only after the quiet period; each `cartActivity` signal moves the deadline (a signal at +40 and +80 minutes pushes the check to +140 minutes); `cartClosed` ends it with no calls; `isCartAbandoned` false means no reminder. |
| accountDeletion | Waits the grace period, confirms the account is still deactivated, then deletes; `accountReactivated` before the deadline means no call, even long after it; `isAccountDeactivated` false means no delete. |

**A bug the tests found.** `cartRecoveryWorkflow` woke from its wait with a condition (`Date.now() < lastActivityMs + delay - 1000`) that is true as soon as the workflow starts, so it looped forever inside one workflow task and never sent a reminder (the worker logged "workflow task duration exceeded"). It now remembers the last-activity time when the wait began and wakes early only when a `cartActivity` signal changed it. No version guard (`patched`) was added because the old code could not finish a run.

**Failure path.** When the final retry of a workflow's key activity fails, the workflow calls `reportWorkflowFailure` and rethrows the original error, so Temporal records the run as failed. The contract (`WorkflowFailureActivityContract`) and the helper `reportFailureAndRethrow` are in the pure file `workflows/workflow-failure.util.ts`; the activity (`WorkflowFailureActivities`, `bootstrap/activities/workflow-failure.activities.ts`, registered in `workflows.module.ts` and `build-activities.util.ts`) publishes `workflow.failed` through the standalone outbox helper. The payload is `{ workflowType, workflowId, taskQueue, reason }`; the reason is the root error message passed through `summarizeError` (emails, long numbers and tokens blanked, 200 characters), never an input payload. The report is best effort (3 attempts, errors swallowed) and a cancellation is not reported. The `ops-alerts` consumer is now bound to `workflow.failed` (queue `q.nuts.ops-alerts`) and notifies the admins with the existing 10-minute rate limit, grouped by workflow type. `workflow.stalled` stays planned.

**Announcements also become FAILED.** `AnnouncementPublishActivityContract` gained `markAnnouncementFailed`, implemented by `AdminAnnouncementsService.markDeliveryFailed`: a row still SCHEDULED or PUBLISHING becomes FAILED with a sanitized `lastError`, and `announcement.failed` (plus the audit entry the fan-out consumer also writes) is published in the same transaction; any other state is left alone. The workflow calls it before reporting, best effort.

**`cart.abandoned`.** `CartRecoveryActivities.sendAbandonedCartReminder` now publishes `cart.abandoned` (`{ cartId, userId, itemCount }`) in the same transaction that marks the cart alerted, just before `cart.reminder_sent`; a retry that finds the cart already marked publishes neither. Live, outbox; no consumer is bound yet (`cart-events` stays planned).

**Dead code removed.** `UsersService.purgeScheduledDeletions` (no caller; the `UserAccountCleanupJob` it served no longer exists) and its batch-size constant. No `TEMPORAL_ENABLED` leftovers remain in `ops/`; older audit documents still describe the situation before Stage 4a as history.

**Not identical.** A failing workflow now makes two extra activity calls (report, and mark FAILED for announcements) before it fails. There is no longer a cron backstop for accounts whose workflow was lost; the Temporal Schedule for it is part of the next job.

**Still planned.** `workflow.stalled`, the `paymentVerification` workflow and Temporal Schedules.

## Payment verification (Stage 4c-1)

`paymentVerificationWorkflow` makes sure no initiated payment is left unresolved: a customer who paid but whose webhook or redirect never arrived is not left stuck, and a payment that never resolves is flagged for a person.

**Trigger.** `payment-verification-trigger` (`modules/payments/consumers/`, queue `q.nuts.wf-payment-verification`, bindings `payment.initiated`, `payment.confirmed`, `payment.failed`). `payment.initiated` starts the workflow (id `payment-verification:<paymentId>`, queue `nuts-payments`, reject-duplicate, so a redelivery is a no-op); `payment.confirmed` and `payment.failed` send the `paymentSettled` signal (no running workflow is fine). Retry and dead-letter queues are the standard ones.

**Timeline** (`payment-verification.constants.ts`): wait 15 minutes, verify; if still pending wait 1 hour, verify; 6 hours; 24 hours: four checks over about 31 hours 15 minutes. After the fourth check with the payment still pending the workflow calls `markChargeNeedsReview`. The signal ends the workflow at once with no further calls. A verify that keeps failing after its activity retries (provider outage) counts as pending for that round; the review activity failing reports through `reportFailureAndRethrow` and fails the run.

**Activities** (`modules/payments/activities/payment-verification.activities.ts`).
- `verifyPendingPayment(paymentId, attempt)`: `settled` if the payment is no longer PENDING; otherwise it calls `PaymentConfirmationService.verifyPendingForWorkflow`, which asks Paystack through the same `confirm` path the webhook and verify endpoint use (so `payment.confirmed` / `payment.failed` are published in that transaction). Paystack errors are thrown (`verifyTransaction(reference, { throwOnError: true })`), so Temporal retries; the normal callers still get `null` on an error.
- **Dead order.** If the payment is PENDING but its order is no longer PENDING (cancelled or expired), nothing is settled automatically (the existing settle path would mark the payment SUCCESS without moving the order and publish no event). The activity asks Paystack once: if the charge succeeded it publishes `payment.reconciliation_needed` (kind `charge`, reason says money was received for a dead order) and ends the workflow; if not paid there is nothing owed and the workflow ends without an alert. The payment status is not changed.
- `markChargeNeedsReview(paymentId, reason, attempts)`: publishes `payment.reconciliation_needed` with `{ kind: 'charge', paymentId, orderId, attempts, reason }` in a transaction (and an audit row); nothing if the payment was resolved meanwhile. The payment status is left as it is (there is no suitable status).

**Notices.** `refund-events` handles `payment.reconciliation_needed`: a refund payload keeps its "A refund needs attention" notice; kind `charge` produces "A payment could not be verified" linking to the order, with its own dedupe key `RECONCILIATION_NEEDED:charge:<paymentId>:ADMIN:<adminId>`. `ops-alerts` is not bound to the event.

## Scheduled jobs on Temporal Schedules (Stage 4c-2)

Every `@Cron` decorator is gone. A Temporal Schedule per job starts the generic `scheduledJobWorkflow({ job })`, which calls one activity, `runScheduledJob(job)`, with a start-to-close timeout per job (`timeoutMinutes`), three attempts (30 s, doubling) and the standard failure report (`reportFailureAndRethrow`, so an exhausted job raises `workflow.failed`). The jobs keep their logic and their Redis `runWithCronLock` guard; only the trigger changed.

| Job (schedule id `job:<name>`) | Cron | Timezone | Queue | Runs |
|---|---|---|---|---|
| `processed-event-cleanup` | `50 3 * * *` | Africa/Lagos | nuts-default | `ProcessedEventService.pruneOldRecords` |
| `webhook-inbox-retention` | `55 3 * * *` | Africa/Lagos | nuts-default | `WebhookInboxService.pruneProcessed` |
| `activity-retention` | `30 3 * * *` | Africa/Lagos | nuts-default | `ActivityRetentionJob.pruneExpiredActivity` |
| `outbox-published-retention-cleanup` | `0 3 * * *` | Africa/Lagos | nuts-default | `OutboxRelay.prunePublishedEvents` |
| `outbox-stalled-event-alert` | `*/5 * * * *` | Africa/Lagos | nuts-default | `OutboxRelay.reportStalledEvents` |
| `notification-retention` | `0 0 * * *` | Africa/Lagos | nuts-default | `NotificationRetentionJob.handleRetentionCleanup` |
| `abandoned-cart-purge` | `0 0 * * *` | UTC (no zone was set) | nuts-default | `AbandonedCartPurgeJob.purgeAbandonedCarts` |
| `voucher-claim-cleanup` | `0 4 * * *` | UTC (no zone was set) | nuts-default | `VoucherClaimCleanupJob.purge` |
| `vendor-weekly-summary` | `0 8 * * 1` | Africa/Lagos | nuts-comms | `VendorSummaryJob.handleWeeklySummary` |

**Where.** The list is `SCHEDULED_JOBS` (`infrastructure/workflows/workflows/scheduled-jobs.constants.ts`, pure, with a spec for unique names, valid crons and real task queues). The handlers are `SCHEDULED_JOB_HANDLERS` in `bootstrap/activities/scheduled-job.activities.ts` (a compile-time check that every name has one; the activity resolves the provider with `ModuleRef.get(..., { strict: false })`). The workflows module imports the modules that own the jobs.

**Registration.** On every workflows start `syncSchedules` (`bootstrap/utils/schedule-registration.util.ts`) creates each schedule, or updates it when it already exists (`ScheduleAlreadyRunning`), and deletes `job:`-prefixed schedules that are no longer listed. Policies: overlap SKIP, catch-up window 1 minute, pause-on-failure false; a schedule an operator paused stays paused. Concurrent workers converge on the same state. A Temporal error stops the worker from starting.

**Enforcement.** `scripts/check-architecture.mjs` rule `api:8` forbids `@Cron` anywhere in `apps/api/src`, with no exceptions.

**Vendor weekly summary.** The email and the notice are now outbox commands (`email.dispatch`, `notification.dispatch`, content unchanged) written in one transaction with `vendor.weekly_summary_ready` (payload `{ vendorId, period: { start, end } }`, live, outbox). The job no longer publishes to the broker, so its `api:7` allowlist entry is gone. The event has no consumer yet (`analytics-projections`, planned).

**`@nestjs/schedule` stays.** The outbox relay's 10-second dispatch loop uses `@Interval`, so the package and `ScheduleModule.forRoot()` remain; they now run no crons.

**Behaviour that is not identical.** (1) A job runs in the `workflows` program (any replica) instead of the old `scheduler` process (Stage 5a removed that process). (2) Jobs that catch and log their own errors still end the run as successful, so Temporal retries only a job that throws (the vendor summary, a lock held elsewhere is a quiet skip as before). (3) A tick missed while `workflows` was down is caught up only if it is under a minute old; before, it was lost. (4) The two jobs with no timezone were on the process timezone; they are now UTC explicitly.

## One vocabulary for the processes (Stage 5a)

The running processes now have one name each, used identically as the `PROCESS_ROLE` value, the PM2 program, the Compose service, the Prometheus job, the health and metrics label, the env var prefix, the npm script and in the docs.

| Was | Now | What it runs |
|---|---|---|
| `api` | `api` | HTTP and SSE |
| `queue-worker` | `events` | RabbitMQ consumers and the outbox relay (`bootstrap/events.ts`) |
| `workflow-worker` | `workflows` | Temporal workflows, activities and every Temporal Schedule (`bootstrap/workflows.ts`) |
| `scheduler` | removed | nothing ran in it once all nine cron jobs became Temporal Schedules |
| `all` | `all` | single-process debug role |

Consequences. The `crons` capability and `stopCronsUnlessSchedulerRole` are gone (no `@Cron` exists, rule `api:8`); `ScheduleModule.forRoot()` stays only because the outbox relay uses `@Interval` (Stage 5b moved both into the events program's composition: the relay now runs only where `EventsModule` is loaded). `BackgroundTarget` is `events | workflows`; Redis keys are `nuts:heartbeat:events` and `nuts:heartbeat:workflows`; `nuts_background_up{target}` carries those two values. Env vars: `QUEUE_WORKER_*` became `EVENTS_*`, `WORKFLOW_WORKER_*` became `WORKFLOWS_*`, `SCHEDULER_*` was removed. Compose services are `events` / `workflows` (containers `nuts-dev-events`, `nuts-dev-workflows`) and `events-prod` / `workflows-prod` (`nuts-events`, `nuts-workflows`); the Dockerfile targets (`dev-workflow`, `runner-workflow`) and image tags (`nuts/api-workflow`) keep their names, and that Debian image runs the `workflows` program. Prometheus jobs are `nuts-events` and `nuts-workflows`. Naming rules: [processes-and-monitoring.md](../operations/processes-and-monitoring.md#naming).

## Composition roots: each process loads only what it runs (Stage 5b)

Until now every process booted the whole `AppModule` and the consumers silently skipped themselves with `if (!roleCan('consumers')) return;`. Now the **module graph is the switch**: a process runs a thing because its root module imports it, and no business code checks the role. `roleCan`, the `http` and `consumers` capabilities and the guard in all 32 consumers are gone (rule `api:9` keeps it that way). The role name still exists for ports, the heartbeat, logs and metric labels, and for the entry points to pick a root.

| Process | Entry point | Root module | Loads |
|---|---|---|---|
| `api` | `main.ts` | `AppModule` | feature modules with their controllers, infrastructure, the SSE subscriber (`NotificationsStreamModule`), the heartbeat watchdog, the cache warm-up; **no consumers, no outbox relay, no dead-letter reporter** |
| `events` | `bootstrap/events.ts` | `EventsModule.forGroups(groups)` | infrastructure, the outbox relay and its poll, the dead-letter reporter, the `events` heartbeat, the feed warmer and the consumer modules of the chosen groups; no HTTP |
| `workflows` | `bootstrap/workflows.ts` | `WorkflowsModule` | infrastructure, the feature modules the activities need, the activities, the `workflows` heartbeat, the outbox relay (wake-up and the two outbox jobs only, no poll); no consumers |
| `all` (debug) | `main.ts` | `AllModule` = `AppModule` + `EventsModule.forGroups()` | both, once: shared modules are static classes, so nothing registers twice |

`RuntimeCoreModule` (config and logging) is a static module imported by `AppModule` and `EventsModule`, so `all` loads it once.

**Wiring modules.** Feature modules provide their controllers and services and **never a consumer**. Each domain with consumers has `modules/<domain>/<domain>-consumers.module.ts` (`<Domain>ConsumersModule`), which provides that domain's consumers and imports only what they inject (for example `PaymentsConsumersModule` imports `PaymentsModule`, which now also exports `WebhookInboxService` and `PaymentConfirmationService`). Event-only providers moved with their consumer: `OrderEventNotificationsService` (notifications) and `ReviewAggregateService` (reviews). `ops-alerts` lives in the notifications domain but belongs to the `platform` group, so it has its own `OpsAlertsConsumersModule`. `workflow-start` is `infrastructure/workflows/workflow-start.module.ts`.

**Event-only behaviour that used to hide behind a role check** is now a provider that only the right root imports: the Redis subscriber for live notifications (`NotificationsSseSubscriberService`, api and `all`), the feed warmer (`PersonalizedFeedWarmerService`, via `RecommendationsWarmerModule`, events and `all`), the heartbeat senders (`EventsHeartbeatService` in `EventsModule`, `WorkflowsHeartbeatService` in `WorkflowsModule`), the api's start-up warning about missing programs (`HeartbeatWatchdogService`), `OutboxRelayModule` and `DlqEventModule`.

**Groups.** `bootstrap/event-groups.constants.ts` is the one table; each consumer domain is in exactly one group (a spec proves it). `EVENTS_GROUPS` (comma list; empty or unset runs all groups; an unknown name stops the start-up) selects them.

| Group | Wiring modules | Consumers |
|---|---|---|
| `payments` | payments, wallets | payment-webhook, order-confirmation-email, refund-events, refund-reconcile-trigger, payment-verification-trigger, wallet-ledger |
| `orders` | orders, referrals | stock-release, voucher-release, order-payment-expiry-trigger, referral-reward |
| `notifications` | notifications | notifications, email, user-emails, vendor-follow, wishlist-alerts, user-lifecycle, vendor-lifecycle, wallet-events, announcement-fanout, security-alerts, order-events |
| `catalog` | products, reviews, platform | inventory, low-stock, review-aggregate, cache-invalidation |
| `analytics` | tracking | tracking |
| `platform` | audit, workflow-start, ops-alerts | audit, workflow-start, ops-alerts |
| `lifecycle` | users, announcements, cart | account-deletion-trigger, announcement-publish-trigger, cart-recovery-trigger |

This differs from the table in "Consumers and process groups" in two places, on purpose: the three workflow triggers for announcements, cart and account deletion are in `lifecycle` (not `notifications`), and `order-payment-expiry-trigger` stays with the orders domain (`orders`, not `payments`) because one wiring module belongs to one domain. Splitting moves work between processes, it does not change queues, bindings or behaviour.

**Enforcement.** `scripts/check-architecture.mjs` rule `api:9`: a class named `*Consumer` may be provided only in `modules/<domain>/*-consumers.module.ts`, `bootstrap/events.module.ts` or `infrastructure/workflows/workflow-start.module.ts` (never a feature module or `AppModule`), and `roleCan` may not appear anywhere in `apps/api/src`; no exceptions.

**Proving the graphs.** `bootstrap/module-graph.spec.ts` reads the `@Module` metadata (imports, providers, dynamic modules, `forwardRef`) without booting anything, and asserts that no `*Consumer` is reachable from `AppModule`, that every consumer the event catalog lists as running and every file under `modules/**/consumers` is reachable from `EventsModule.forGroups(all)` exactly once, that each group contains exactly its own consumers (the payments group has none of the notification ones), that `AllModule` adds no duplicate registration, and that `WorkflowsModule` has no consumer. `bootstrap/module-di.spec.ts` compiles `AppModule`, `EventsModule` (all groups, `payments`, `catalog`), `WorkflowsModule` and `AllModule` with Nest's real injector, stubbing only the clients that open a connection (database, Redis, broker, Temporal, mail, Cloudinary), so a missing provider or import fails in jest. It found one real bug: `WorkflowsModule` could not resolve `PaymentConfirmationService` (not exported by `PaymentsModule`), which would have failed at boot. Neither spec boots the application: nothing here has been run against a live database, Redis, RabbitMQ or Temporal.

**What changed for the api.** The api no longer loads `OutboxRelay`, so it neither runs the 10-second poll nor wakes the relay after a commit: an event the api writes is relayed by the events process within one poll (at most about 10 seconds) instead of immediately. Before, the api, the events process and `all` all ran the relay (the earlier text said only the roles with consumers; no code enforced that). Also, `all` now runs the heartbeat watchdog, so it logs the missing-`workflows` warning after 90 s, as the api does.

**Running one group per deployment (production).** The same image runs any subset: set `EVENTS_GROUPS` on an events deployment (for example `payments`, or `orders,catalog,analytics,platform,lifecycle`) and `TEMPORAL_TASK_QUEUES` on a workflows deployment (for example `nuts-payments`). A real deployment gives each group its own deployment with its own resources and autoscaling: events deployments scale on the depth of their queues (the group's `q.nuts.*` queues), workflows deployments on Temporal schedule-to-start latency for their task queues. Every group and every task queue must be served by exactly one deployment type, or its queues stop being consumed; leave `EVENTS_GROUPS` unset to run all groups in one process. No compose rehearsal of this ships in the repository, and none of it has been run against a live broker or Temporal.

## Immediate relay after a commit (Stage 5c)

Stage 5b took the relay out of the api, so an event the api wrote waited for the next 10-second poll. Stage 5c adds a best-effort wake-up hint, decided in [ADR 0006](adr/0006-outbox-retry-ordering-and-relay-ownership.md) (decision 6). After commit, `OutboxService.wakeRelay()` publishes an empty-of-data message on the Redis channel `nuts:outbox:wake`; `OutboxWakeListener` (in `OutboxRelayModule`, so only events, workflows and all) subscribes on a duplicated connection and calls the relay's wake; a wake that arrives during a pass sets a flag and causes exactly one trailing pass (at most 5 in a row, then the poll takes over). The poll remains the guarantee: a missed hint costs at most about 10 seconds. The listener and publisher are proved with fakes in jest only; nothing was run against a live Redis.

## Stage 6 hardening notes

- **Handler time limit.** A queue handler that runs past `HANDLER_TIMEOUT_MS` (30 s) is failed and retried, and its third argument, an `AbortSignal`, is aborted. A handler that can stop early (a loop over many rows, a call that accepts a signal) should check or pass on the signal; one that ignores it keeps running until it finishes, which is safe because consumers are idempotent by event id and database statements are capped by `DB_STATEMENT_TIMEOUT_MS`. **Adopted so far:** the email consumer passes the signal to `EmailService.sendEmail` and on to the Brevo request (`SendEmailOptions.signal`, combined with the provider's own 8 s timeout), so a timed-out handler stops its in-flight send instead of finishing it in the background. **Deliberately not threaded:** Paystack's verify call, which is read-only, already bounded by its own timeout and sits deep inside the payment-confirmation code; passing a signal through that money path would add risk for no gain.
- **Channel errors.** A RabbitMQ channel error is logged and the connection is rebuilt (with its topology and consumers) instead of crashing the process.
- **In-process cache.** Each process keeps a few seconds of hot entries in memory. `CacheService` announces explicit deletes, pattern deletes and full clears on the Redis channel `nuts:cache:invalidate`, and every other process drops its matching local copies. It is a best-effort hint: the short timer is the backstop if one is lost.
- **Vendor wallet findings.** A refund that arrives after the vendor's earnings were settled to the available balance cannot be reversed from pending. The wallet ledger publishes `payment.reconciliation_needed` with `kind: 'vendor_wallet'`, which reaches the admins as a notice through the same consumer as the refund and charge cases.
- **Refund statuses.** Only the refund process may set an order to `REFUND_PENDING` or `REFUNDED`; `OrderStatusService.transition` refuses them.
- **Queue wait.** `nuts_consumer_queue_wait_seconds{queue}` records how long a message waited before a consumer started it; a rising value means consumers are behind.
