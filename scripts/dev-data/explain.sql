-- Query timings with EXPLAIN ANALYZE, run inside a transaction that is ALWAYS rolled back (nothing persists).
-- Output: timing|query|milliseconds | plan note
BEGIN;
SET LOCAL statement_timeout = '120s';
CREATE FUNCTION pg_temp.t(label text, q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE l text; ms text := '?'; plan text := ''; rows_ text := '?';
BEGIN
  FOR l IN EXECUTE 'EXPLAIN (ANALYZE, BUFFERS OFF, TIMING OFF) ' || q LOOP
    IF l LIKE 'Execution Time:%' THEN ms := regexp_replace(l, '[^0-9.]', '', 'g'); END IF;
    IF l ~ 'Seq Scan' AND plan NOT LIKE '%seq scan%' THEN plan := plan || 'seq scan '; END IF;
    IF l ~ 'Index Scan|Index Only Scan' AND plan NOT LIKE '%index scan%' THEN plan := plan || 'index scan '; END IF;
    IF l ~ 'Bitmap (Heap|Index) Scan' AND plan NOT LIKE '%bitmap%' THEN plan := plan || 'bitmap index '; END IF;
  END LOOP;
  RETURN 'timing|' || label || '|' || ms || ' ms|' || trim(plan);
END $$;

SELECT pg_temp.t('search products ILIKE name (index allowed)', $q$SELECT id FROM products WHERE name ILIKE '%ankara%' LIMIT 20$q$);
SELECT pg_temp.t('search products ILIKE sku (index allowed)', $q$SELECT id FROM products WHERE sku ILIKE '%SEED-SKU-0123%' LIMIT 20$q$);
SELECT pg_temp.t('search users ILIKE email (index allowed)', $q$SELECT id FROM users WHERE email ILIKE '%seed-user-12%' LIMIT 20$q$);
SELECT pg_temp.t('search orders ILIKE orderNumber (index allowed)', $q$SELECT id FROM orders WHERE "orderNumber" ILIKE '%SEED-ORD-0001%' LIMIT 20$q$);
SET LOCAL enable_bitmapscan = off; SET LOCAL enable_indexscan = off; SET LOCAL enable_indexonlyscan = off;
SELECT pg_temp.t('search products ILIKE name (forced seq scan = no index)', $q$SELECT id FROM products WHERE name ILIKE '%ankara%' LIMIT 20$q$);
SELECT pg_temp.t('search products count for ILIKE name (no index, full count)', $q$SELECT count(*) FROM products WHERE name ILIKE '%ankara%'$q$);
SELECT pg_temp.t('search users ILIKE email (no index)', $q$SELECT count(*) FROM users WHERE email ILIKE '%seed-user-12%'$q$);
SELECT pg_temp.t('search orders ILIKE orderNumber (no index)', $q$SELECT count(*) FROM orders WHERE "orderNumber" ILIKE '%SEED-ORD-0001%'$q$);
RESET enable_bitmapscan; RESET enable_indexscan; RESET enable_indexonlyscan;

SELECT pg_temp.t('public vendor list cold compute: all active products of all vendors', $q$SELECT p.id, p."categoryId", p."vendorId" FROM products p JOIN vendors v ON v.id = p."vendorId" WHERE v."isActive" AND v."isApproved" AND p."isActive" AND NOT p."isDeleted"$q$);
SELECT pg_temp.t('vendor product-performance (vendor 1, 730 days, all products)', $q$SELECT p.id, count(DISTINCT oi.id) sold, COALESCE(sum(oi."totalPrice"),0) rev, (SELECT count(*) FROM product_views pv WHERE pv."productId" = p.id AND pv."createdAt" > now() - interval '730 days') views, (SELECT count(*) FROM shopper_activity sa WHERE sa.product_id = p.id AND sa.created_at > now() - interval '730 days') acts FROM products p LEFT JOIN order_items oi ON oi."productId" = p.id WHERE p."vendorId" = 'seed-vendor-1' GROUP BY p.id$q$);
SELECT pg_temp.t('admin revenue by day over 730 days', $q$SELECT date_trunc('day', o."createdAt") d, sum(p.amount) FROM payments p JOIN orders o ON o.id = p."orderId" WHERE p.status = 'SUCCESS' AND o."createdAt" > now() - interval '730 days' GROUP BY 1$q$);
SELECT pg_temp.t('vendor revenue ranking over all order items', $q$SELECT oi."vendorId", sum(oi."totalPrice") FROM order_items oi JOIN orders o ON o.id = oi."orderId" WHERE o.status <> 'CANCELLED' GROUP BY 1 ORDER BY 2 DESC LIMIT 20$q$);
SELECT pg_temp.t('wallet GET recompute for a zero-wallet vendor (unbounded order_items scan)', $q$SELECT oi."totalPrice", o.status FROM order_items oi JOIN orders o ON o.id = oi."orderId" WHERE oi."vendorId" = 'seed-vendor-101'$q$);
SELECT pg_temp.t('wishlist consumer findMany for the most popular product (rows loaded)', $q$SELECT id, "userId", "lastObservedAt", "lastObservedStock" FROM wishlist_items WHERE "productId" = 'seed-product-1' AND "lastObservedStock" <= 0$q$);
SELECT pg_temp.t('weekly vendor-summary style aggregation (all time)', $q$SELECT oi."vendorId", sum(oi."totalPrice") FROM order_items oi JOIN orders o ON o.id = oi."orderId" WHERE o.status != 'CANCELLED' GROUP BY 1$q$);
SELECT pg_temp.t('stuck PENDING orders scan (what an expiry sweep would read)', $q$SELECT id FROM orders WHERE status = 'PENDING' AND "createdAt" < now() - interval '15 minutes'$q$);

-- Cost of one notification insert (what each wishlister costs the consumer, database part only)
DO $$
DECLARE t0 timestamptz; i int; per numeric; rows_ int;
BEGIN
  t0 := clock_timestamp();
  FOR i IN 1..2000 LOOP
    INSERT INTO notifications (id, "userId", role, type, title, message, "updatedAt", "dedupeKey")
    VALUES ('seed-measure-' || i, 'seed-user-' || (1 + i % 5000), 'USER', 'RESTOCKED', 't', 'm', localtimestamp, 'seed-measure-' || i);
    UPDATE wishlist_items SET "lastObservedAt" = localtimestamp WHERE id = 'seed-wish-' || i;
  END LOOP;
  per := extract(epoch FROM clock_timestamp() - t0) * 1000 / 2000;
  SELECT count(*) INTO rows_ FROM wishlist_items WHERE "productId" = 'seed-product-1' AND "lastObservedStock" <= 0;
  RAISE NOTICE 'timing|per-wishlister database cost (insert notification + update wishlist), ms|%|rows for product 1: %', round(per, 3), rows_;
  RAISE NOTICE 'timing|projected DB-only time for product 1 at that cost (sequential), seconds|%|handler timeout is 30 s', round(per * rows_ / 1000, 1);
  RAISE NOTICE 'timing|wishlisters that fit in 30 s at DB-only cost|%|real app adds Prisma, preference and queue overhead per row', floor(30000 / per);
END $$;
ROLLBACK;
