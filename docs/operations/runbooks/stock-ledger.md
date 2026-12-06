# Stock ledger runbook

How stock numbers are kept honest, what the alerts mean and what to do about them. The design is in
[Delivery and inventory design](../../architecture/delivery-and-inventory-design.md).

## The rules

- Every stock number (a product's, or a variant's) is the sum of its **ledger lines** (`stock_history`). A
  product with variants holds none itself; its variants do.
- A quantity changes in one place only: `modules/inventory` (`applyStockChange` and `setStockTo`). Each change
  is one guarded update plus one line, in the caller's transaction. The architecture check fails the build if
  any other code writes a quantity.
- A line is **never edited or deleted** (a database trigger refuses it). A mistake is fixed by a new line.
- Stock can never go below zero (a guarded update, and a database constraint behind it).
- A change with an idempotency key is recorded once however often it is attempted.
- Every line has a reason from a fixed list and says who or what caused it and which order, if any.

## Two pools

A product or variant holds its stock in two places: **at NUTS House** (`houseStock`, counted by NUTS House staff) and
**with the vendor** (the rest). `stock` is both together, which is what a customer can buy. Each ledger line names its
`pool`, so each pool is proved on its own.

- An order takes from NUTS House first, then from the vendor's stock. If it needed any vendor stock, that vendor owes
  NUTS House a drop-off; if NUTS House covered everything, nobody does and the delivery is ready to pack at once.
- A cancel, expiry or refund puts each unit back where it came from.
- A vendor changing their stock changes only their pool. NUTS House stock changes only through stock-in, counts and
  adjustments by NUTS House staff.

## What a line says

`reason` is one of: `OPENING_BALANCE`, `LEGACY`, `PRODUCT_CREATED`, `VENDOR_SET`, `ADMIN_ADJUSTMENT`,
`ORDER_PLACED`, `ORDER_CANCELLED`, `ORDER_EXPIRED`, `ORDER_REFUNDED`, `STOCK_IN`, `COUNT_CORRECTION`, `DAMAGE`,
`LOSS`, `FOUND`, `RETURN_RESTOCK`. `pool` is `VENDOR` (stock still with the vendor) or `NUTS_HOUSE` (counted at NUTS House);
everything is `VENDOR` until NUTS House stock-in exists. `orderId` names the order for order lines.

To read one product's history:

```sql
SELECT "createdAt", reason, adjustment, "oldStockQuantity", "newStockQuantity", "orderId", "actorType", description
FROM stock_history WHERE "productId" = '<id>' AND "variantId" IS NULL ORDER BY "createdAt";
```

Use `"variantId" = '<id>'` for a variant.

## The nightly check and its alerts

A schedule (`job:stock-ledger-check`, 03:20 UTC) compares every product and variant with the sum of its lines and
leaves the result in Redis, which the api and events programs report as `nuts_stock_ledger_mismatches` and
`nuts_stock_ledger_checked_timestamp_seconds`.

| Alert | Means | Do |
|---|---|---|
| `StockLedgerMismatch` (critical) | A quantity cannot be explained by its lines | The workflows log has a `stock.ledger_mismatch` entry with the kind (`product`, `variant`, `variant-product`, or `house-product` / `house-variant` when the NUTS House part is off) and id of up to 20 examples. Find how it got there (below), add a correcting line, and run the check again |
| `StockLedgerCheckStale` (warning) | The check has not finished for 36 hours | Look at the schedule in Temporal and the workflows program. Run it by hand: `temporal schedule trigger -n nuts-dev --schedule-id job:stock-ledger-check` |

Run the check by hand at any time with that command; it only reads.

### Fixing a mismatch

1. Find the cause before correcting: a new code path that writes `stock` directly, a hand edit in the database, a
   migration. A mismatch is a bug report, not just a number.
2. Decide the true quantity (count it, or reason from the orders).
3. Record the difference as one line through the stock service (an admin stock adjustment with a clear note),
   never by editing the row or a ledger line. A product with variants must hold zero: correct it with a
   `COUNT_CORRECTION` line.
4. Run the check again; it must report 0.

## Proving concurrency

`npm run drill:stock --prefix apps/api` (run inside the api container) borrows one real product, races more buyers
than there are units, sends the same idempotency key eight times at once, puts the stock back, and checks that
the quantity still equals its lines; then counts stock into NUTS House, races buyers across both pools, restores each unit to its own pool (twice, the repeat adding nothing) and checks both pools against their lines. Last run: 6 December 2026,
all 17 checks passed (3 of 10 buyers got a unit, then 5 of 10 across both pools with NUTS House's units sold first,
stock never below zero, a repeated key applied once). See also [Resilience drills](resilience-drills.md).

## Adding a place that changes stock

Do not write the quantity yourself. Call `applyStockChange` (or `setStockTo` for an exact value) with the
caller's transaction, a reason from the list and, where a retry is possible, an idempotency key. If no reason
fits, add one to `StockMovementReason` in a migration and to `STOCK_REASON_TEXT`.
