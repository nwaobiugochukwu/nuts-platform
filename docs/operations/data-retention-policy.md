# Data Retention and Account Deletion Policy

Last updated: 2026-12-03

This document defines how long data is kept, when it is deleted, and what happens
to a user's account after they deactivate it. All timers are enforced by either
a nightly maintenance job or a Temporal workflow (W8), depending on the runtime
environment.

## Retention periods

Every number here is read from the code that enforces it, and each row names that code, so this page can be checked against it. A value changed in code must be changed here in the same pull request. These are the product's technical defaults, not legal advice: how long orders, payments and audit records must be kept is for an accountant or lawyer to confirm.

### Removed automatically

Each is a Temporal Schedule run by the `workflows` process (see [Temporal](temporal.md)).

| Data | Kept for | Schedule | Code |
|---|---|---|---|
| Processed-event records (consumer idempotency) | 14 days | `processed-event-cleanup` | `ProcessedEventService.pruneOldRecords` |
| Webhook inbox, processed | 30 days | `webhook-inbox-retention` | `WebhookInboxService.pruneProcessed` |
| Webhook inbox, failed | 90 days | `webhook-inbox-retention` | `WebhookInboxService.pruneProcessed` |
| Outbox events, published | 90 days | `outbox-published-retention-cleanup` | `OutboxRelay.prunePublishedEvents` |
| Outbox events, dead (retries exhausted) | 180 days | `outbox-published-retention-cleanup` | `OutboxRelay.prunePublishedEvents` |
| Notifications, read | 90 days | `notification-retention` | `NotificationRetentionJob` |
| Notifications, unread | 180 days | `notification-retention` | `NotificationRetentionJob` |
| Product views and shopper activity | 730 days | `activity-retention` | `ActivityRetentionJob` |
| Recommendation events (follow and unfollow are kept) and guest recent views | 180 days | `activity-retention` | `ActivityRetentionJob` |
| Abandoned carts | 30 days untouched | `abandoned-cart-purge` | `AbandonedCartPurgeJob` |
| Voucher claims, expired or released | 7 days after expiry or release | `voucher-claim-cleanup` | `VoucherClaimCleanupJob` |

Failed webhook and dead outbox rows are kept longer than processed ones so they can be investigated and replayed. They are removed after that because their payloads can contain personal data.

### Kept with no automatic removal

| Data | Why | Open question |
|---|---|---|
| Active user profile | Needed for the account | Removed by the deletion flow below |
| Order records | Legal and audit obligation | Required period to be confirmed |
| Payment records and refunds | Financial regulation | Required period to be confirmed |
| Wallet ledger | Financial regulation | Required period to be confirmed |
| Audit log (`audit_logs`) | Evidence of who changed what; the database rejects any change or delete (see [Audit trail](audit-trail.md)) | Retention, archiving and read access are planned, not implemented |
| Search queries | Search quality | No period set |
| Session and refresh tokens | Security | Revoked on logout and on deactivation |

### Giving a person their data

A signed-in user can download their data at `GET /account/data-export` (`UserDataExportService`). It never includes credentials or session secrets. Promotional email carries a one-click unsubscribe link and is sent only to people who opted in to promotions (`marketingPromos`, off by default).

## Account deactivation and deletion

A user may deactivate their own account at any time. The following happens
immediately:

1. The account is marked inactive (`isActive = false`).
2. All active session tokens are invalidated (`tokenVersion` incremented).
3. `scheduledPermanentDeleteAt` is set to `now + ACCOUNT_DELETION_GRACE_DAYS`.

After the grace period (default **60 days**, overridable via
`ACCOUNT_DELETION_GRACE_DAYS` env var), the account is permanently deleted by
the:

- **W8 Temporal workflow**: started on deactivation by the account-deletion trigger consumer (from `user.deactivated`);
  sleeps for the grace period; cancels if `accountReactivated` signal arrives; then
  calls `UsersService.deleteSingleAccount`.

There is no separate cron backstop: the old daily cleanup job and `UsersService.purgeScheduledDeletions` were removed in Stage 4b (they had no caller). If the workflow fails after its retries, `workflow.failed` alerts the admins. A Temporal Schedule that sweeps for accounts past `scheduledPermanentDeleteAt` is planned.

If the user logs back in during the grace period their account is reactivated and
the deletion workflow is cancelled. If an admin suspended the account the user
must contact support to reactivate.

## What "permanent deletion" does

When the grace period ends, `UsersService.deleteSingleAccount` runs:

1. Personal fields are **anonymised** (email freed, name, phone, password, Google id and avatar cleared), sessions and tokens are revoked, and push subscriptions, shipping addresses and known devices are removed.
2. An account with **no history** (orders, carts, payments, wallet) has its row deleted.
3. An account **with history** keeps its anonymised row. Orders and payments are **kept** (legal obligation) with `userId` set to null; carts are removed; wallet ledger rows stay on the kept row.
4. `user.anonymised` and `user.deleted` events are published in the same transaction.
5. Wishlist, review and notification rows are deleted by cascade when the row is deleted.

## Vendor accounts

Vendors cannot self-deactivate. An admin may suspend or deactivate a vendor account.
The same 60-day grace period applies. Vendor earnings in the wallet ledger are
retained indefinitely.

## Implementation references

- Grace period constant: `apps/api/src/modules/users/constants/account-lifecycle.constants.ts`
  (`DEFAULT_ACCOUNT_DELETION_GRACE_DAYS = 60`)
- Env override: `ACCOUNT_DELETION_GRACE_DAYS` (integer, days)
- Temporal workflow: `apps/api/src/infrastructure/workflows/workflows/account-deletion.workflow.ts`
- Activity: `apps/api/src/modules/users/activities/account-deletion.activities.ts`
- Service method: `UsersService.deleteSingleAccount`
