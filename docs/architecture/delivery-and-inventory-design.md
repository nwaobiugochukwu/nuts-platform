# Delivery and inventory design

**Status: approved 6 December 2026.** This replaces phase 1 of the [NUTS House fulfillment and delivery plan](hub-fulfillment-and-delivery-plan.md), which stays as background for the later phases. It is the plan we build from; each row says what we decided, not what is built yet.

## The idea in one paragraph

Every order is delivered from NUTS House: one delivery, one fee, one arrival window. Customers never see where an item was before it reached NUTS House. Each product has stock at NUTS House and stock still with the vendor; customers see one combined number. NUTS House is where we want stock to end up, so the system nudges vendors to move fast sellers there. Inventory is a ledger: every change is recorded, and the numbers can always be explained.

## Words

Customers and staff only see **order**, **delivery**, **store**, **NUTS House** and **stock**. In code and database: `parcel` is `delivery`, and `handover` is `store drop-off`. Customers never see NUTS House versus store.

## What customers see

| Where | What |
|---|---|
| Stock | "In stock", "Few left (3)" when low (the product's own low-stock level), or "Out of stock" |
| Product page | A rough range until an area is chosen, then an exact window and a "from" fee. The area is remembered; a saved address sets it |
| Order | One timeline: Preparing, Packed, Out for delivery, Delivered. No NUTS House or store lines |
| Late | "Taking a little longer than expected", with a new window. No reason given |

## Stock

Each product (and variant) has two pools: stock **at NUTS House** (counted by NUTS House staff) and stock **with the vendor**. Customers see NUTS House + vendor stock combined, where the vendor part is capped (see below).

- **Allocation:** an order takes from NUTS House first, then from the vendor's stock. Any part that comes from the vendor creates a **store drop-off** with a deadline (24 hours after payment).
- **One door:** one stock service is the only way to change a quantity. An architecture check fails the build if other code updates stock directly.
- **Ledger:** every change is an immutable line with a fixed reason (stock in, reserved, released, shipped, return, damage, loss, found, count correction, vendor edit). Mistakes are fixed by a new line, never an edit.
- **Balances:** per product and pool: on hand, reserved, available. Updated in the same transaction as the ledger line. The database refuses negative stock. Every movement has a unique key, so repeats do nothing.
- **Nightly check:** rebuild each balance from the ledger, compare, alert on any difference.
- **Who changes what:** vendors edit their own stock (recorded, never below what open orders reserved, a short reason for a drop of more than half or to zero). NUTS House stock changes only through NUTS House stock-ins, counts and adjustments.
- **Vendor-stock safeguards:** a cap on how much vendor-held stock a vendor can sell, which grows with their on-time rate and falls with misses. A missed drop-off deadline cancels and refunds that item automatically. "Few left" is based on NUTS House stock plus the capped vendor stock.
- **Opening balance:** when the ledger starts, every product gets one opening line equal to today's stock, so nothing changes on day one.

## Restock nudges

A scheduled job works out recent sales per NUTS House product. When NUTS House stock would last fewer than **7 days** (or falls under the vendor's minimum), the vendor is notified with a suggested amount (about **14 days** of sales) and a one-tap "I'll send it", which creates an expected stock-in that NUTS House counts in. One reminder a day. If a NUTS House product sells out with no response, the reminder is firmer and admin is told. These are suggestions with an on-time score, not penalties, to start.

## Delivery fee and arrival time

- **Fee:** NUTS House to customer. Base amount, four distance bands, an extra for crossing between Island and Mainland, a minimum and a cap, free above ₦50,000 (editable). Locked when shown at checkout, stored on the order. Admin edits the numbers and NUTS House location; each order keeps the version it used.
- **Arrival window:** ready time (now for NUTS House items; the drop-off deadline, then the real drop-off, for vendor items) + about an hour at NUTS House + travel time (road distance and time of day) + a buffer. It is an estimate with honest updates, recalculated as the order moves; never a guarantee.
- **Lagos only.** Until the map pin exists, customers choose an area from a Lagos list; the same chooser is used on the product page, cart and checkout.

## Money

- **Payments:** online (built) and cash on delivery.
- **Refunds:** decided by our system or an admin, and paid back by Paystack to the original card or bank (partial refunds supported). Cash-on-delivery refunds go to the customer's wallet by default, bank transfer on request. Automatic only when the cause is clear (store missed the deadline, NUTS House rejected the item). Every refund records its trigger, reason and amount in the audit trail.
- **Who bears it:** before the vendor's payout it reduces their earnings; after payout it is clawed back from the next one; if the fault is ours it is absorbed by the platform. Paystack's fee terms are confirmed before launch.
- **Returns:** request within a set number of days, approval, NUTS House inspection, restock, refund with any voucher discount shared per item.
- **Vendor money:** commission per item, payout after delivery plus a dispute window, clawbacks, and a screen that says why a payout is pending.
- **Cash on delivery:** the rider collects, remits, and daily reconciliation catches any gap; refusals are recorded.

## Riders and proof of delivery

A simple rider screen (tasks, accept, arrived, delivered), the delivery status and the rider on a map on the order page, and a delivery code the customer reads to the rider, with a photo.

## Left out for now

Splitting deliveries, a late-store choice screen, more than one NUTS House, rider batching, peak-day pricing, bulky, fragile or perishable item rules, tax and invoices, and fraud tools. They are added only if the pilot shows a need.

## Build order

1. This page.
2. Rename, and a neutral customer timeline.
3. NUTS House staff role.
4. Stock ledger, balances and reservations; move checkout, cancel, refund and expiry onto the stock service.
5. Two pools, NUTS-House-first allocation, "Few left (N)", vendor and NUTS House stock screens.
6. NUTS House stock-in, counts, corrections, the nightly check, the admin stock-problems view.
7. Vendor-stock cap, on-time score, drop-off deadlines, reminders, automatic cancel and refund.
8. Sales-speed job, restock requests, notifications.
9. Refund rules and maths, wallet refunds.
10. Returns.
11. Vendor money and payouts.
12. Cash on delivery.
13. Area chooser, fee bands, arrival window, quote on the order.
14. Product page, cart and checkout estimates.
15. Rider portal and tracking.
16. Delivery code, photo, failed delivery.
17. Staff tools, metrics, alerts, runbooks, rider-location privacy.
18. Failure drill and a small pilot.
19. Hard deadlines and reminders as Temporal workflows.
20. Per-shelf admin report.
21. Browser and load tests, accessibility, bundle budget.
22. Backlog.

Nothing after step 6 starts until the nightly stock check passes on the development data.

## Progress

| Step | State |
|---|---|
| 1. Design page | done 6 Dec |
| 2. Rename and neutral customer timeline | done 6 Dec; the rename migration is applied and NUTS House flow was re-run live under the new names |
| 3. NUTS House staff role | done 6 Dec: an admin account has a scope, `FULL` or `NUTS_HOUSE`. A NUTS-House-only admin can use only routes marked `@NutsHouseAccess()` (NUTS House console and the admin sign-in, profile and sign-out) and gets 403 everywhere else, so a new admin screen is closed to them by default. Full admins create NUTS House accounts and switch a scope on the staff page; a scope change signs the account out. `npm run db:demo-admin` creates `demo.admin@nuts.example` and `demo.nutshouse@nuts.example` |
| 4. Stock ledger | done 6 Dec: `stock_history` is the ledger (reason, pool, order, idempotency key, actor; append-only by trigger; no negative stock by constraint). Every quantity change goes through `modules/inventory` (checkout, cancel, expiry, refund, vendor and admin edits, variants, opening stock, the legacy inventory consumer), enforced by an architecture check. One opening-balance line per quantity whose history did not add up (5,993), and a correcting line for variant products, which hold no stock themselves. Nightly check `job:stock-ledger-check` with alerts. A live race drill and a live checkout-and-cancel passed. **Reservations are derived, not a separate table:** stock is taken at checkout and given back on cancel, so what is reserved is what open orders hold. A table will come with step 5, when stock is split into NUTS House and vendor pools |
| 5. Two stock pools | done 6 Dec: `houseStock` (the part counted at NUTS House) beside `stock` (what a customer can buy) on products and variants, with constraints so neither pool can go negative. An order takes from NUTS House first, then from the vendor's own stock, as one ledger line per pool; a cancel, expiry or refund returns each unit to the pool it came from (read from the order's own ledger lines; an order from before the ledger returns to the vendor). A vendor owes a drop-off only for stock taken from their own pool, and an order served entirely from NUTS House is ready to pack at once. The nightly check now proves each pool separately. Shoppers see "In stock", "Few left (N)" (the number only when low, at the product's own level) or "Out of stock". Vendors have a Stock screen (their own products: at NUTS House, with you, total, and the history behind each number); NUTS House staff have a Stock tab in the console (everyone's, read-only until step 6 adds stock-in and counts). The race drill covers buyers racing across both pools |
| 6 onward | not started |
