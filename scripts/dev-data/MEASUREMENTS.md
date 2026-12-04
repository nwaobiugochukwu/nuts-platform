# Large seed: measurements (item|metric|value)

1|vendors that have order items (delete wipes them)|175
1|total vendors|217
1|order_items destroyed if ALL those vendors were deleted|250089
1|order_items destroyed by deleting the single biggest vendor|11300
1|wallet_transactions that cascade with vendor wallets|147898
1|vendor_wallets that cascade with vendors|177
1|products that have order items (hard delete wipes the lines)|18545
1|variants that have order items|18242
1|orders left with zero lines if their vendor is deleted (single-vendor orders, all vendors)|25390
2|active customers with at least one order (route not guarded)|13633
2|orders that route would cascade-delete (all customers)|100027
2|payments that route would cascade-delete|100027
2|paid (SUCCESS) payments among them, naira|12948302670
2|largest single customer: orders lost|503
3|vendors listed publicly (active and approved)|217
3|vendors whose login email + phone + names are exposed|217
4|push subscriptions stored (no per-user cap)|2001
4|users with a push subscription|2001
9|SCHEDULED and past due (never delivered)|10
9|SCHEDULED in the future (rescheduling keeps the old timer)|5
9|PUBLISHING stuck longer than the 15 min lease|5
9|FAILED (no retry)|2
9|audience size, customers (active)|19122
9|audience size, vendors (active)|217
10|deactivated users past the 60-day grace period|700
10|  ...of which have orders/carts/payments (deletion fails)|400
10|    - with orders|300
10|    - with a cart only|100
10|  ...of which have no related records (deletion works)|300
10|deactivated users still inside the grace period|200
11|PENDING orders older than the 15 min TTL|1241
11|  ...older than 7 days|1201
11|  ...older than 30 days|1042
11|stock units held by those expired PENDING orders (not restored)|6302
11|naira value of those expired PENDING orders|179198500
11|oldest PENDING order, days|398
11|fresh PENDING orders (inside the TTL)|0
11|PENDING payments|4374
13|payments in REFUND_PENDING|400
13|orders in REFUND_PENDING|400
13|refund attempts not settled (REQUESTED/PENDING/PROCESSING/NEEDS_ATTENTION)|400
13|  ...with 25 or more attempts (polling gave up)|154
13|  ...older than 25 poll intervals (125 min)|400
13|naira stuck in unsettled refunds|52916785
19|vendors with order items AND an all-zero wallet row (GET rewrites it)|40
19|vendors with order items and NO wallet row|20
19|vendors with a non-zero wallet|116
19|order_items scanned (unbounded findMany) for the biggest zero-wallet vendor|1285
19|ledger rows (wallet_transactions) the rewrite does not create|147914
20|wishlist rows on the most-wishlisted product|6500
20|products with 500 or more wishlisters|5
20|products with 1000 or more wishlisters|3
20|restock event would notify (lastObservedStock <= 0) for the top product|6500
21|revenue as the job computes it (all non-cancelled orders), naira|13472781350
21|revenue counting only paid orders (payment SUCCESS), naira|13077632850
21|overstatement, percent|3.0
21|non-cancelled but unpaid/refunded order lines counted as revenue|7097
21|worst single vendor overstatement, percent|27.6
22|soft-deleted reviews (their author cannot review that product again)|1459
22|categories holding only soft-deleted products (delete returns a vague 400)|2
24|orders in SHIPPED (shipping address still editable)|3005
24|orders in PROCESSING or CONFIRMED (editable by design)|5511
25|users holding more than one active cart|4000
25|surplus active carts (beyond one per user)|4600
25|users with 3 or more active carts|600
25|wishlist (user, product) pairs duplicated through a null variant|1509
25|surplus duplicate wishlist rows|1509
28|orders in CONFIRMED|1505
28|stock units that would NOT be restored if all were cancelled|7351
28|cancelled/refunded orders whose stock was never restored (stockRestored = false)|1354
28|stock units stuck in those cancelled/refunded orders|6977
29|active vendors the public list computes per cold request|217
29|active products loaded by that cold compute (no limit)|19576
30|products (non-variant, active, not deleted) with stock < 5 (alert rule)|1373
30|products with stock <= 5 (dashboard rule)|1818
30|products with stock < their own lowStockThreshold (ignored by alerts)|1366
30|products where the three rules disagree|527
30|variants with stock < 5 / <= 5|2189 / 2861
30|products at stock 0 / 1-4 / exactly 5|397 / 976 / 445
30|orders counted in order totals (non-cancelled)|92023
30|orders counted in revenue (paid)|89182
30|difference: orders counted but not paid|2841
30|carts older than 30 days (purged) yet inside a 730-day funnel|3983
30|carts within 30 days|6020
31|anonymous-writable recommendation rows (sessions without a user)|1747
31|products with a placeholder (non-matching) image|0
42|product_views older than 30 days (policy)|192569
42|product_views older than 730 days (what the job really enforces)|17654
42|product_views kept beyond policy but inside the 730-day job window|174915
42|shopper_activity older than 30 d / older than 730 d|288659 / 26405
42|recommendation_events older than 30 d (policy) / 180 d (job)|92639 / 55303
42|notifications older than 90 d (policy) / unread older than 180 d (job)|155110 / 44037
42|search_queries with a user id (no purge job, not in policy)|30012
42|search_queries older than 90 days|38674
42|processed_events older than 14 days (policy window)|15385
44|webhook_inbox FAILED older than 30 days (never purged)|400
44|webhook_inbox RECEIVED older than 30 days (never purged)|300
44|webhook_inbox PROCESSED older than 30 days (purged nightly)|800
44|outbox_events DEAD (never pruned)|600
44|outbox_events FAILED (never pruned)|400
44|outbox_events PUBLISHED older than 90 days (pruned nightly)|2500
45|audit_logs rows|20142
45|audit_logs rows holding an email/phone/address in the payload|20007
45|audit_logs rows with an IP address and user agent kept forever|20126
45|audit_logs older than 365 days (never anonymised)|9594
45|public review authors whose full name is shown (active reviews)|12376
img|seeded products total|20000
img|seeded products with a Cloudinary image|20000
img|seeded product_images rows not on Cloudinary|0
img|distinct image URLs used by seeded products|184
img|seeded vendors with a logo|200
rows|admin_announcements|31
rows|categories|24
rows|vendor_wallets|177
rows|discount_codes|309
rows|vendors|217
rows|referrals|2002
rows|payment_refunds|1600
rows|push_subscriptions|2001
rows|webhook_inbox|3002
rows|outbox_events|5065
rows|discount_code_usages|9882
rows|carts|10012
rows|processed_events|20013
rows|shipping_addresses|14028
rows|users|20022
rows|cart_items|24892
rows|vendor_follows|30011
rows|products|20025
rows|search_queries|50029
rows|product_variants|21897
rows|stock_history|50021
rows|reviews|50183
rows|audit_logs|20142
rows|product_images|29823
rows|wishlist_items|60011
rows|recommendation_events|106171
rows|orders|100027
rows|payments|100027
rows|order_items|250089
rows|product_views|200320
rows|wallet_transactions|147914
rows|shopper_activity|300048
rows|notifications|200102
rows|order_status_history|198802
rows|database size|1118 MB
EXIT=0

# Query timings
BEGIN
SET
CREATE FUNCTION
timing|search products ILIKE name (index allowed)|137.811 ms|seq scan
timing|search products ILIKE sku (index allowed)|19.471 ms|seq scan
timing|search users ILIKE email (index allowed)|15.423 ms|seq scan
timing|search orders ILIKE orderNumber (index allowed)|286.266 ms|bitmap index index scan
SET
SET
SET
timing|search products ILIKE name (forced seq scan = no index)|171.085 ms|seq scan
timing|search products count for ILIKE name (no index, full count)|157.584 ms|seq scan
timing|search users ILIKE email (no index)|151.402 ms|seq scan
timing|search orders ILIKE orderNumber (no index)|798.932 ms|seq scan
RESET
RESET
RESET
timing|public vendor list cold compute: all active products of all vendors|57.879 ms|seq scan
timing|vendor product-performance (vendor 1, 730 days, all products)|22718.336 ms|index scan bitmap index
timing|admin revenue by day over 730 days|2117.620 ms|seq scan
timing|vendor revenue ranking over all order items|1599.774 ms|seq scan
timing|wallet GET recompute for a zero-wallet vendor (unbounded order_items scan)|784.183 ms|index scan
timing|wishlist consumer findMany for the most popular product (rows loaded)|12.847 ms|bitmap index index scan
timing|weekly vendor-summary style aggregation (all time)|1514.392 ms|seq scan
timing|stuck PENDING orders scan (what an expiry sweep would read)|54.223 ms|seq scan
timing|per-wishlister database cost (insert notification + update wishlist), ms|21.880|rows for product 1: 6500
timing|projected DB-only time for product 1 at that cost (sequential), seconds|142.2|handler timeout is 30 s
timing|wishlisters that fit in 30 s at DB-only cost|1371|real app adds Prisma, preference and queue overhead per row
DO
ROLLBACK
EXIT=0
