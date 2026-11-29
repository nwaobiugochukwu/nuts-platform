# Data Retention and Account Deletion Policy

Last updated: 2026-11-29

This document defines how long data is kept, when it is deleted, and what happens
to a user's account after they deactivate it. All timers are enforced by either
a nightly maintenance job or a Temporal workflow (W8), depending on the runtime
environment.

## Retention periods

| Data type | Retention | Why |
|---|---|---|
| Active user profile | Until deletion requested | Needed for the account |
| Deactivated account | 60-day grace period | User can reactivate; see below |
| Order records | Indefinitely | Legal and audit obligation |
| Payment records | Indefinitely | Financial regulation requirement |
| Wallet ledger | Indefinitely | Financial regulation requirement |
| Notifications | 90 days | Operational use only |
| Product view events | 30 days | Analytics/recommendations |
| Recommendation events | 30 days | Model training window |
| Outbox published events | 90 days | Idempotency audit trail |
| Processed message records | 14 days | Deduplication window |
| Webhook inbox records | 30 days | Paystack reconciliation window |
| Session tokens / refresh tokens | Revoked on deactivation / logout | Security |
| Audit events | Indefinitely | Compliance |

## Account deactivation and deletion

A user may deactivate their own account at any time. The following happens
immediately:

1. The account is marked inactive (`isActive = false`).
2. All active session tokens are invalidated (`tokenVersion` incremented).
3. `scheduledPermanentDeleteAt` is set to `now + ACCOUNT_DELETION_GRACE_DAYS`.

After the grace period (default **60 days**, overridable via
`ACCOUNT_DELETION_GRACE_DAYS` env var), the account is permanently deleted by
either:

- **W8 Temporal workflow** (when `TEMPORAL_ENABLED=true`): started on deactivation;
  sleeps for the grace period; cancels if `accountReactivated` signal arrives; then
  calls `UsersService.deleteSingleAccount`.
- **Daily maintenance cron** (`UserAccountCleanupJob`, runs at 02:00 Lagos time):
  finds accounts where `scheduledPermanentDeleteAt <= now` and calls
  `UsersService.purgeScheduledDeletions`. Used when Temporal is disabled.

If the user logs back in during the grace period their account is reactivated and
the deletion workflow is cancelled. If an admin suspended the account the user
must contact support to reactivate.

## What "permanent deletion" does

When a user is permanently deleted:

1. Personal fields are **anonymised** (email, name, phone, password → empty/null).
2. The user row itself is deleted.
3. Orders, payments and wallet ledger rows are **kept** (legal obligation). The
   `userId` foreign key on orders is set to null by the database cascade.
4. Cart, wishlist, review and notification rows are deleted by cascade.
5. An audit event `USER_PERMANENTLY_DELETED` is written to the audit log.

## Vendor accounts

Vendors cannot self-deactivate. An admin may suspend or deactivate a vendor account.
The same 60-day grace period applies. Vendor earnings in the wallet ledger are
retained indefinitely.

## Implementation references

- Grace period constant: `apps/api/src/modules/users/constants/account-lifecycle.constants.ts`
  (`DEFAULT_ACCOUNT_DELETION_GRACE_DAYS = 60`)
- Env override: `ACCOUNT_DELETION_GRACE_DAYS` (integer, days)
- Temporal workflow: `apps/api/src/infrastructure/workflows/workflows/account-deletion.workflow.ts`
- Activity: `apps/api/src/infrastructure/workflows/activities/account-deletion.activities.ts`
- Maintenance cron: `apps/api/src/modules/users/jobs/user-account-cleanup.job.ts`
- Service method: `UsersService.deleteSingleAccount` / `UsersService.purgeScheduledDeletions`
