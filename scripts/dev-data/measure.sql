-- Per-case numbers for the findings list (read-only). Output: item|metric|value
-- Item numbers refer to the final findings list (Tier 0 = 1-8, workflows 9-18, correctness 19-32, ops 33-41,
-- privacy 42-45). Counts cover the WHOLE database (seeded + original rows) unless the metric says otherwise.
-- Assumptions are the app's own constants: unpaid-order TTL 15 min, grace period 60 days, low stock threshold 5.
-- read-only by construction: SELECT statements only

-- 1  Deleting a vendor / product / variant cascades into order items and wallets
SELECT 1, 'vendors that have order items (delete wipes them)', count(DISTINCT "vendorId") FROM order_items;
SELECT 1, 'total vendors', count(*) FROM vendors;
SELECT 1, 'order_items destroyed if ALL those vendors were deleted', count(*) FROM order_items;
SELECT 1, 'order_items destroyed by deleting the single biggest vendor', max(c) FROM (SELECT count(*) c FROM order_items GROUP BY "vendorId") x;
SELECT 1, 'wallet_transactions that cascade with vendor wallets', count(*) FROM wallet_transactions WHERE vendor_wallet_id IS NOT NULL;
SELECT 1, 'vendor_wallets that cascade with vendors', count(*) FROM vendor_wallets;
SELECT 1, 'products that have order items (hard delete wipes the lines)', count(DISTINCT "productId") FROM order_items;
SELECT 1, 'variants that have order items', count(DISTINCT "variantId") FROM order_items WHERE "variantId" IS NOT NULL;
SELECT 1, 'orders left with zero lines if their vendor is deleted (single-vendor orders, all vendors)', count(*) FROM (SELECT "orderId" FROM order_items GROUP BY "orderId" HAVING count(DISTINCT "vendorId") = 1) x;

-- 2  DELETE /users/delete lets a customer wipe own orders and payments
SELECT 2, 'active customers with at least one order (route not guarded)', count(*) FROM users u WHERE role = 'USER' AND "isActive" AND EXISTS (SELECT 1 FROM orders o WHERE o."userId" = u.id);
SELECT 2, 'orders that route would cascade-delete (all customers)', count(*) FROM orders;
SELECT 2, 'payments that route would cascade-delete', count(*) FROM payments;
SELECT 2, 'paid (SUCCESS) payments among them, naira', COALESCE(round(sum(amount)), 0) FROM payments WHERE status = 'SUCCESS';
SELECT 2, 'largest single customer: orders lost', max(c) FROM (SELECT count(*) c FROM orders GROUP BY "userId") x;

-- 3  Public vendor endpoints leak private details
SELECT 3, 'vendors listed publicly (active and approved)', count(*) FROM vendors WHERE "isActive" AND "isApproved";
SELECT 3, 'vendors whose login email + phone + names are exposed', count(*) FROM vendors WHERE "isActive" AND "isApproved" AND email IS NOT NULL;

-- 4  Push SSRF
SELECT 4, 'push subscriptions stored (no per-user cap)', count(*) FROM push_subscriptions;
SELECT 4, 'users with a push subscription', count(DISTINCT "userId") FROM push_subscriptions;

-- 9  Announcements
SELECT 9, 'SCHEDULED and past due (never delivered)', count(*) FROM admin_announcements WHERE status = 'SCHEDULED' AND scheduled_at <= now();
SELECT 9, 'SCHEDULED in the future (rescheduling keeps the old timer)', count(*) FROM admin_announcements WHERE status = 'SCHEDULED' AND scheduled_at > now();
SELECT 9, 'PUBLISHING stuck longer than the 15 min lease', count(*) FROM admin_announcements WHERE status = 'PUBLISHING' AND processing_at < now() - interval '15 minutes';
SELECT 9, 'FAILED (no retry)', count(*) FROM admin_announcements WHERE status = 'FAILED';
SELECT 9, 'audience size, customers (active)', count(*) FROM users WHERE role = 'USER' AND "isActive";
SELECT 9, 'audience size, vendors (active)', count(*) FROM vendors WHERE "isActive";

-- 10  Account deletion
SELECT 10, 'deactivated users past the 60-day grace period', count(*) FROM users WHERE NOT "isActive" AND "scheduledPermanentDeleteAt" <= now();
SELECT 10, '  ...of which have orders/carts/payments (deletion fails)', count(*) FROM users u WHERE NOT "isActive" AND "scheduledPermanentDeleteAt" <= now()
  AND (EXISTS (SELECT 1 FROM orders o WHERE o."userId" = u.id) OR EXISTS (SELECT 1 FROM carts c WHERE c."userId" = u.id) OR EXISTS (SELECT 1 FROM payments p WHERE p."userId" = u.id));
SELECT 10, '    - with orders', count(*) FROM users u WHERE NOT "isActive" AND "scheduledPermanentDeleteAt" <= now() AND EXISTS (SELECT 1 FROM orders o WHERE o."userId" = u.id);
SELECT 10, '    - with a cart only', count(*) FROM users u WHERE NOT "isActive" AND "scheduledPermanentDeleteAt" <= now() AND EXISTS (SELECT 1 FROM carts c WHERE c."userId" = u.id) AND NOT EXISTS (SELECT 1 FROM orders o WHERE o."userId" = u.id);
SELECT 10, '  ...of which have no related records (deletion works)', count(*) FROM users u WHERE NOT "isActive" AND "scheduledPermanentDeleteAt" <= now()
  AND NOT EXISTS (SELECT 1 FROM orders o WHERE o."userId" = u.id) AND NOT EXISTS (SELECT 1 FROM carts c WHERE c."userId" = u.id) AND NOT EXISTS (SELECT 1 FROM payments p WHERE p."userId" = u.id);
SELECT 10, 'deactivated users still inside the grace period', count(*) FROM users WHERE NOT "isActive" AND "scheduledPermanentDeleteAt" > now();

-- 11  Unpaid orders (expiry)
SELECT 11, 'PENDING orders older than the 15 min TTL', count(*) FROM orders WHERE status = 'PENDING' AND "createdAt" < now() - interval '15 minutes';
SELECT 11, '  ...older than 7 days', count(*) FROM orders WHERE status = 'PENDING' AND "createdAt" < now() - interval '7 days';
SELECT 11, '  ...older than 30 days', count(*) FROM orders WHERE status = 'PENDING' AND "createdAt" < now() - interval '30 days';
SELECT 11, 'stock units held by those expired PENDING orders (not restored)', COALESCE(sum(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi."orderId" WHERE o.status = 'PENDING' AND o."createdAt" < now() - interval '15 minutes' AND NOT o."stockRestored";
SELECT 11, 'naira value of those expired PENDING orders', COALESCE(round(sum("finalAmount")), 0) FROM orders WHERE status = 'PENDING' AND "createdAt" < now() - interval '15 minutes';
SELECT 11, 'oldest PENDING order, days', COALESCE(round(extract(epoch FROM now() - min("createdAt")) / 86400), 0) FROM orders WHERE status = 'PENDING';
SELECT 11, 'fresh PENDING orders (inside the TTL)', count(*) FROM orders WHERE status = 'PENDING' AND "createdAt" >= now() - interval '15 minutes';
SELECT 11, 'PENDING payments', count(*) FROM payments WHERE status = 'PENDING';

-- 13  Refunds
SELECT 13, 'payments in REFUND_PENDING', count(*) FROM payments WHERE status = 'REFUND_PENDING';
SELECT 13, 'orders in REFUND_PENDING', count(*) FROM orders WHERE status = 'REFUND_PENDING';
SELECT 13, 'refund attempts not settled (REQUESTED/PENDING/PROCESSING/NEEDS_ATTENTION)', count(*) FROM payment_refunds WHERE status IN ('REQUESTED', 'PENDING', 'PROCESSING', 'NEEDS_ATTENTION');
SELECT 13, '  ...with 25 or more attempts (polling gave up)', count(*) FROM payment_refunds WHERE status IN ('REQUESTED', 'PENDING', 'PROCESSING', 'NEEDS_ATTENTION') AND attempts >= 25;
SELECT 13, '  ...older than 25 poll intervals (125 min)', count(*) FROM payment_refunds WHERE status IN ('REQUESTED', 'PENDING', 'PROCESSING', 'NEEDS_ATTENTION') AND "createdAt" < now() - interval '125 minutes';
SELECT 13, 'naira stuck in unsettled refunds', COALESCE(round(sum(amount)), 0) FROM payment_refunds WHERE status IN ('REQUESTED', 'PENDING', 'PROCESSING', 'NEEDS_ATTENTION');

-- 19  Vendor wallet GET rewrites balances
SELECT 19, 'vendors with order items AND an all-zero wallet row (GET rewrites it)', count(*) FROM vendor_wallets w WHERE balance = 0 AND "pendingBalance" = 0 AND "lifetimeEarnings" = 0 AND EXISTS (SELECT 1 FROM order_items oi WHERE oi."vendorId" = w."vendorId");
SELECT 19, 'vendors with order items and NO wallet row', count(*) FROM vendors v WHERE NOT EXISTS (SELECT 1 FROM vendor_wallets w WHERE w."vendorId" = v.id) AND EXISTS (SELECT 1 FROM order_items oi WHERE oi."vendorId" = v.id);
SELECT 19, 'vendors with a non-zero wallet', count(*) FROM vendor_wallets WHERE balance <> 0 OR "pendingBalance" <> 0 OR "lifetimeEarnings" <> 0;
SELECT 19, 'order_items scanned (unbounded findMany) for the biggest zero-wallet vendor', COALESCE(max(c), 0) FROM (SELECT count(*) c FROM order_items oi JOIN vendor_wallets w ON w."vendorId" = oi."vendorId" WHERE w.balance = 0 AND w."pendingBalance" = 0 AND w."lifetimeEarnings" = 0 GROUP BY oi."vendorId") x;
SELECT 19, 'ledger rows (wallet_transactions) the rewrite does not create', count(*) FROM wallet_transactions;

-- 20  Wishlist consumer
SELECT 20, 'wishlist rows on the most-wishlisted product', max(c) FROM (SELECT count(*) c FROM wishlist_items GROUP BY "productId") x;
SELECT 20, 'products with 500 or more wishlisters', count(*) FROM (SELECT 1 FROM wishlist_items GROUP BY "productId" HAVING count(*) >= 500) x;
SELECT 20, 'products with 1000 or more wishlisters', count(*) FROM (SELECT 1 FROM wishlist_items GROUP BY "productId" HAVING count(*) >= 1000) x;
SELECT 20, 'restock event would notify (lastObservedStock <= 0) for the top product', max(c) FROM (SELECT count(*) c FROM wishlist_items WHERE "lastObservedStock" <= 0 GROUP BY "productId") x;

-- 21  Vendor weekly email counts unpaid and refunded orders as revenue
SELECT 21, 'revenue as the job computes it (all non-cancelled orders), naira', round(sum(oi."totalPrice")) FROM order_items oi JOIN orders o ON o.id = oi."orderId" WHERE o.status <> 'CANCELLED';
SELECT 21, 'revenue counting only paid orders (payment SUCCESS), naira', round(sum(oi."totalPrice")) FROM order_items oi JOIN payments p ON p."orderId" = oi."orderId" WHERE p.status = 'SUCCESS';
SELECT 21, 'overstatement, percent', round(100.0 * (a.x - b.x) / b.x, 1) FROM (SELECT sum(oi."totalPrice") x FROM order_items oi JOIN orders o ON o.id = oi."orderId" WHERE o.status <> 'CANCELLED') a,
  (SELECT sum(oi."totalPrice") x FROM order_items oi JOIN payments p ON p."orderId" = oi."orderId" WHERE p.status = 'SUCCESS') b;
SELECT 21, 'non-cancelled but unpaid/refunded order lines counted as revenue', count(*) FROM order_items oi JOIN orders o ON o.id = oi."orderId" JOIN payments p ON p."orderId" = o.id WHERE o.status <> 'CANCELLED' AND p.status <> 'SUCCESS';
SELECT 21, 'worst single vendor overstatement, percent', round(max(pct), 1) FROM (
  SELECT 100.0 * (sum(oi."totalPrice") FILTER (WHERE o.status <> 'CANCELLED') - sum(oi."totalPrice") FILTER (WHERE p.status = 'SUCCESS')) / NULLIF(sum(oi."totalPrice") FILTER (WHERE p.status = 'SUCCESS'), 0) pct
  FROM order_items oi JOIN orders o ON o.id = oi."orderId" JOIN payments p ON p."orderId" = o.id GROUP BY oi."vendorId" HAVING sum(oi."totalPrice") FILTER (WHERE p.status = 'SUCCESS') > 0) x;

-- 22  Reviews and categories
SELECT 22, 'soft-deleted reviews (their author cannot review that product again)', count(*) FROM reviews WHERE NOT "isActive";
SELECT 22, 'categories holding only soft-deleted products (delete returns a vague 400)', count(*) FROM categories c WHERE EXISTS (SELECT 1 FROM products p WHERE p."categoryId" = c.id)
  AND NOT EXISTS (SELECT 1 FROM products p WHERE p."categoryId" = c.id AND NOT p."isDeleted");

-- 24  Shipped orders can still be re-addressed
SELECT 24, 'orders in SHIPPED (shipping address still editable)', count(*) FROM orders WHERE status = 'SHIPPED';
SELECT 24, 'orders in PROCESSING or CONFIRMED (editable by design)', count(*) FROM orders WHERE status IN ('PROCESSING', 'CONFIRMED');

-- 25  Missing database rules
SELECT 25, 'users holding more than one active cart', count(*) FROM (SELECT "userId" FROM carts WHERE NOT "checkedOut" GROUP BY "userId" HAVING count(*) > 1) x;
SELECT 25, 'surplus active carts (beyond one per user)', COALESCE(sum(c - 1), 0) FROM (SELECT count(*) c FROM carts WHERE NOT "checkedOut" GROUP BY "userId" HAVING count(*) > 1) x;
SELECT 25, 'users with 3 or more active carts', count(*) FROM (SELECT "userId" FROM carts WHERE NOT "checkedOut" GROUP BY "userId" HAVING count(*) >= 3) x;
SELECT 25, 'wishlist (user, product) pairs duplicated through a null variant', count(*) FROM (SELECT 1 FROM wishlist_items WHERE "variantId" IS NULL GROUP BY "userId", "productId" HAVING count(*) > 1) x;
SELECT 25, 'surplus duplicate wishlist rows', COALESCE(sum(c - 1), 0) FROM (SELECT count(*) c FROM wishlist_items WHERE "variantId" IS NULL GROUP BY "userId", "productId" HAVING count(*) > 1) x;

-- 28  CONFIRMED orders cancel without restoring stock
SELECT 28, 'orders in CONFIRMED', count(*) FROM orders WHERE status = 'CONFIRMED';
SELECT 28, 'stock units that would NOT be restored if all were cancelled', COALESCE(sum(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi."orderId" WHERE o.status = 'CONFIRMED';
SELECT 28, 'cancelled/refunded orders whose stock was never restored (stockRestored = false)', count(*) FROM orders WHERE status IN ('CANCELLED', 'REFUNDED') AND NOT "stockRestored";
SELECT 28, 'stock units stuck in those cancelled/refunded orders', COALESCE(sum(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi."orderId" WHERE o.status IN ('CANCELLED', 'REFUNDED') AND NOT o."stockRestored";

-- 29  Caching / vendor list
SELECT 29, 'active vendors the public list computes per cold request', count(*) FROM vendors WHERE "isActive" AND "isApproved";
SELECT 29, 'active products loaded by that cold compute (no limit)', count(*) FROM products p JOIN vendors v ON v.id = p."vendorId" WHERE v."isActive" AND v."isApproved" AND p."isActive" AND NOT p."isDeleted";

-- 30  Analytics and stock definitions
SELECT 30, 'products (non-variant, active, not deleted) with stock < 5 (alert rule)', count(*) FROM products WHERE NOT "hasVariants" AND "isActive" AND NOT "isDeleted" AND stock < 5;
SELECT 30, 'products with stock <= 5 (dashboard rule)', count(*) FROM products WHERE NOT "hasVariants" AND "isActive" AND NOT "isDeleted" AND stock <= 5;
SELECT 30, 'products with stock < their own lowStockThreshold (ignored by alerts)', count(*) FROM products WHERE NOT "hasVariants" AND "isActive" AND NOT "isDeleted" AND stock < "lowStockThreshold";
SELECT 30, 'products where the three rules disagree', count(*) FROM products WHERE NOT "hasVariants" AND "isActive" AND NOT "isDeleted" AND NOT (((stock < 5) = (stock <= 5)) AND ((stock <= 5) = (stock < "lowStockThreshold")));
SELECT 30, 'variants with stock < 5 / <= 5', count(*) FILTER (WHERE stock < 5) || ' / ' || count(*) FILTER (WHERE stock <= 5) FROM product_variants WHERE "isActive" AND NOT "isDeleted";
SELECT 30, 'products at stock 0 / 1-4 / exactly 5', count(*) FILTER (WHERE stock = 0) || ' / ' || count(*) FILTER (WHERE stock BETWEEN 1 AND 4) || ' / ' || count(*) FILTER (WHERE stock = 5) FROM products WHERE NOT "hasVariants" AND "isActive" AND NOT "isDeleted";
SELECT 30, 'orders counted in order totals (non-cancelled)', count(*) FROM orders WHERE status <> 'CANCELLED';
SELECT 30, 'orders counted in revenue (paid)', count(*) FROM payments WHERE status = 'SUCCESS';
SELECT 30, 'difference: orders counted but not paid', (SELECT count(*) FROM orders WHERE status <> 'CANCELLED') - (SELECT count(*) FROM payments WHERE status = 'SUCCESS');
SELECT 30, 'carts older than 30 days (purged) yet inside a 730-day funnel', count(*) FROM carts WHERE NOT "checkedOut" AND "createdAt" < now() - interval '30 days' AND "createdAt" > now() - interval '730 days';
SELECT 30, 'carts within 30 days', count(*) FROM carts WHERE NOT "checkedOut" AND "createdAt" >= now() - interval '30 days';

-- 31  Smaller correctness items
SELECT 31, 'anonymous-writable recommendation rows (sessions without a user)', count(*) FROM recommendation_events WHERE user_id IS NULL;
SELECT 31, 'products with a placeholder (non-matching) image', count(*) FROM product_images WHERE url NOT LIKE 'https://res.cloudinary.com/%';

-- 42  Retention: policy window versus rows actually older
SELECT 42, 'product_views older than 30 days (policy)', count(*) FROM product_views WHERE "createdAt" < now() - interval '30 days';
SELECT 42, 'product_views older than 730 days (what the job really enforces)', count(*) FROM product_views WHERE "createdAt" < now() - interval '730 days';
SELECT 42, 'product_views kept beyond policy but inside the 730-day job window', (SELECT count(*) FROM product_views WHERE "createdAt" < now() - interval '30 days') - (SELECT count(*) FROM product_views WHERE "createdAt" < now() - interval '730 days');
SELECT 42, 'shopper_activity older than 30 d / older than 730 d', count(*) FILTER (WHERE created_at < now() - interval '30 days') || ' / ' || count(*) FILTER (WHERE created_at < now() - interval '730 days') FROM shopper_activity;
SELECT 42, 'recommendation_events older than 30 d (policy) / 180 d (job)', count(*) FILTER (WHERE created_at < now() - interval '30 days') || ' / ' || count(*) FILTER (WHERE created_at < now() - interval '180 days') FROM recommendation_events;
SELECT 42, 'notifications older than 90 d (policy) / unread older than 180 d (job)', count(*) FILTER (WHERE "createdAt" < now() - interval '90 days') || ' / ' || count(*) FILTER (WHERE "createdAt" < now() - interval '180 days' AND NOT "isRead") FROM notifications;
SELECT 42, 'search_queries with a user id (no purge job, not in policy)', count(*) FROM search_queries WHERE "userId" IS NOT NULL;
SELECT 42, 'search_queries older than 90 days', count(*) FROM search_queries WHERE "createdAt" < now() - interval '90 days';
SELECT 42, 'processed_events older than 14 days (policy window)', count(*) FROM processed_events WHERE claimed_at < now() - interval '14 days';

-- 44  Rows never purged
SELECT 44, 'webhook_inbox FAILED older than 30 days (never purged)', count(*) FROM webhook_inbox WHERE status = 'FAILED' AND received_at < now() - interval '30 days';
SELECT 44, 'webhook_inbox RECEIVED older than 30 days (never purged)', count(*) FROM webhook_inbox WHERE status = 'RECEIVED' AND received_at < now() - interval '30 days';
SELECT 44, 'webhook_inbox PROCESSED older than 30 days (purged nightly)', count(*) FROM webhook_inbox WHERE status = 'PROCESSED' AND processed_at < now() - interval '30 days';
SELECT 44, 'outbox_events DEAD (never pruned)', count(*) FROM outbox_events WHERE status = 'DEAD';
SELECT 44, 'outbox_events FAILED (never pruned)', count(*) FROM outbox_events WHERE status = 'FAILED';
SELECT 44, 'outbox_events PUBLISHED older than 90 days (pruned nightly)', count(*) FROM outbox_events WHERE status = 'PUBLISHED' AND "processedAt" < now() - interval '90 days';

-- 45  Audit trail and personal data
SELECT 45, 'audit_logs rows', count(*) FROM audit_logs;
SELECT 45, 'audit_logs rows holding an email/phone/address in the payload', count(*) FROM audit_logs WHERE payload::text ~ '(@|\+234|Street)';
SELECT 45, 'audit_logs rows with an IP address and user agent kept forever', count(*) FROM audit_logs WHERE "ipAddress" IS NOT NULL AND "userAgent" IS NOT NULL;
SELECT 45, 'audit_logs older than 365 days (never anonymised)', count(*) FROM audit_logs WHERE "createdAt" < now() - interval '365 days';
SELECT 45, 'public review authors whose full name is shown (active reviews)', count(DISTINCT "userId") FROM reviews WHERE "isActive";

-- Images: match counts
SELECT 'img', 'seeded products total', count(*) FROM products WHERE id LIKE 'seed-%';
SELECT 'img', 'seeded products with a Cloudinary image', count(DISTINCT pi."productId") FROM product_images pi WHERE pi.id LIKE 'seed-%' AND pi.url LIKE 'https://res.cloudinary.com/%';
SELECT 'img', 'seeded product_images rows not on Cloudinary', count(*) FROM product_images WHERE id LIKE 'seed-%' AND url NOT LIKE 'https://res.cloudinary.com/%';
SELECT 'img', 'distinct image URLs used by seeded products', count(DISTINCT url) FROM product_images WHERE id LIKE 'seed-%';
SELECT 'img', 'seeded vendors with a logo', count(*) FROM vendors WHERE id LIKE 'seed-%' AND "storeLogoUrl" LIKE 'https://res.cloudinary.com/%';

-- Row counts of what is in the database now
SELECT 'rows', t, c FROM (
  SELECT 'users' t, count(*) c FROM users UNION ALL SELECT 'vendors', count(*) FROM vendors UNION ALL SELECT 'categories', count(*) FROM categories
  UNION ALL SELECT 'products', count(*) FROM products UNION ALL SELECT 'product_variants', count(*) FROM product_variants UNION ALL SELECT 'product_images', count(*) FROM product_images
  UNION ALL SELECT 'stock_history', count(*) FROM stock_history UNION ALL SELECT 'orders', count(*) FROM orders UNION ALL SELECT 'order_items', count(*) FROM order_items
  UNION ALL SELECT 'order_status_history', count(*) FROM order_status_history UNION ALL SELECT 'payments', count(*) FROM payments UNION ALL SELECT 'payment_refunds', count(*) FROM payment_refunds
  UNION ALL SELECT 'vendor_wallets', count(*) FROM vendor_wallets UNION ALL SELECT 'wallet_transactions', count(*) FROM wallet_transactions
  UNION ALL SELECT 'discount_codes', count(*) FROM discount_codes UNION ALL SELECT 'discount_code_usages', count(*) FROM discount_code_usages
  UNION ALL SELECT 'carts', count(*) FROM carts UNION ALL SELECT 'cart_items', count(*) FROM cart_items UNION ALL SELECT 'wishlist_items', count(*) FROM wishlist_items
  UNION ALL SELECT 'reviews', count(*) FROM reviews UNION ALL SELECT 'notifications', count(*) FROM notifications UNION ALL SELECT 'shopper_activity', count(*) FROM shopper_activity
  UNION ALL SELECT 'product_views', count(*) FROM product_views UNION ALL SELECT 'recommendation_events', count(*) FROM recommendation_events
  UNION ALL SELECT 'search_queries', count(*) FROM search_queries UNION ALL SELECT 'vendor_follows', count(*) FROM vendor_follows
  UNION ALL SELECT 'referrals', count(*) FROM referrals UNION ALL SELECT 'push_subscriptions', count(*) FROM push_subscriptions
  UNION ALL SELECT 'admin_announcements', count(*) FROM admin_announcements UNION ALL SELECT 'webhook_inbox', count(*) FROM webhook_inbox
  UNION ALL SELECT 'outbox_events', count(*) FROM outbox_events UNION ALL SELECT 'processed_events', count(*) FROM processed_events
  UNION ALL SELECT 'audit_logs', count(*) FROM audit_logs UNION ALL SELECT 'shipping_addresses', count(*) FROM shipping_addresses
) z;
SELECT 'rows', 'database size', pg_size_pretty(pg_database_size(current_database()));
