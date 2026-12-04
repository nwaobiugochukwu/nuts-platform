-- Development dataset: orders, their lines, status history, payments, refunds and discount use.
--
-- Orders are in states the system can really be in: delivered (most), on their way, being prepared,
-- cancelled before payment, or refunded. There are no orders left pending for months or refunds stuck
-- half-way, because the system would be handling those (and a loader must not invent a backlog).
-- Order 1 to 25 belong to the demo customer.

-- Products an order may contain: live ones, ranked by popularity. Shoppers buy affordable things far more often
-- than expensive ones, so the cheaper a product, the higher it ranks, with noise so that some dear items still sell.
CREATE TEMP TABLE dd_elig ON COMMIT DROP AS
SELECT row_number() OVER (ORDER BY price * (0.4 + 1.2 * pg_temp.hf('el' || n)), n)::int AS rn, n AS product_n
FROM dd_prod WHERE NOT is_inactive;
-- Looked up by rank for every order line and every browsing event: an index makes each one a single probe.
CREATE UNIQUE INDEX ON dd_elig (rn);
ANALYZE dd_elig;
-- How many there are, counted once: counting inside a per-row lookup re-counts them for every row.
CREATE TEMP TABLE dd_elig_n ON COMMIT DROP AS SELECT count(*)::int AS n FROM dd_elig;

CREATE TEMP TABLE dd_varcount ON COMMIT DROP AS
SELECT product_n, count(*)::int AS c FROM dd_var GROUP BY product_n;

CREATE TEMP TABLE dd_order0 ON COMMIT DROP AS
SELECT x.n, x.status, x.user_n,
       CASE x.status
         WHEN 'CONFIRMED'  THEN 0.1 + pg_temp.hf('oa' || x.n) * 2
         WHEN 'PROCESSING' THEN 0.5 + pg_temp.hf('oa' || x.n) * 3
         WHEN 'SHIPPED'    THEN 1 + pg_temp.hf('oa' || x.n) * 6
         WHEN 'CANCELLED'  THEN 5 + pg_temp.hf('oa' || x.n) * 230
         WHEN 'REFUNDED'   THEN 15 + pg_temp.hf('oa' || x.n) * 200
         ELSE 9 + power(pg_temp.hf('oa' || x.n), 1.25) * 240 END AS base_age,
       CASE WHEN pg_temp.hf('on' || x.n) < 0.55 THEN 1 WHEN pg_temp.hf('on' || x.n) < 0.85 THEN 2
            WHEN pg_temp.hf('on' || x.n) < 0.96 THEN 3 ELSE 4 END AS n_items
FROM (
  SELECT g AS n,
         CASE WHEN pg_temp.hf('os' || g) < 0.03 THEN 'CONFIRMED'  WHEN pg_temp.hf('os' || g) < 0.07 THEN 'PROCESSING'
              WHEN pg_temp.hf('os' || g) < 0.13 THEN 'SHIPPED'    WHEN pg_temp.hf('os' || g) < 0.20 THEN 'CANCELLED'
              WHEN pg_temp.hf('os' || g) < 0.23 THEN 'REFUNDED'   ELSE 'DELIVERED' END AS status,
         CASE WHEN g <= 25 THEN 1 ELSE 1 + floor(3200 * power(pg_temp.hf('ou' || g), 1.6))::int END AS user_n
  FROM generate_series(1, 9000) g
) x;

CREATE TEMP TABLE dd_oi ON COMMIT DROP AS
SELECT o.n AS order_n, i AS idx, p.n AS product_n, p.price, p.vendor_n, p.has_var, p.name, p.sku, p.age_days AS product_age,
       1 + (CASE WHEN pg_temp.hf('oq' || o.n || '-' || i) < 0.78 THEN 0 WHEN pg_temp.hf('oq' || o.n || '-' || i) < 0.93 THEN 1 ELSE 2 END) AS qty,
       CASE WHEN p.has_var THEN 1 + floor(pg_temp.hf('ov' || o.n || '-' || i) * vc.c)::int END AS var_k
FROM dd_order0 o
CROSS JOIN generate_series(1, 4) i
JOIN dd_elig e ON e.rn = 1 + floor((SELECT n FROM dd_elig_n) * power(pg_temp.hf('oi' || o.n || '-' || i), 2.2))::int
JOIN dd_prod p ON p.n = e.product_n
LEFT JOIN dd_varcount vc ON vc.product_n = p.n
WHERE i <= o.n_items;

CREATE INDEX ON dd_oi (order_n);
ANALYZE dd_oi;

-- An order is never older than its customer or any product on it.
CREATE TEMP TABLE dd_order ON COMMIT DROP AS
SELECT o.n, o.status, o.user_n,
       LEAST(o.base_age, u.age_days - 1, (SELECT min(i.product_age) FROM dd_oi i WHERE i.order_n = o.n) - 1) AS age_days
FROM dd_order0 o JOIN dd_user u ON u.n = o.user_n;

CREATE TEMP TABLE dd_ot ON COMMIT DROP AS
SELECT o.n, o.status, o.user_n, o.age_days,
       pg_temp.ago(o.age_days) AS created_at,
       (localtimestamp - pg_temp.ago(o.age_days)) AS elapsed,
       t.total
FROM dd_order o JOIN (SELECT order_n, sum(qty * price) AS total FROM dd_oi GROUP BY order_n) t ON t.order_n = o.n;

ANALYZE dd_ot;

-- Each customer's first order (it may use the welcome code).
CREATE TEMP TABLE dd_first_order ON COMMIT DROP AS
SELECT DISTINCT ON (user_n) user_n, n AS order_n FROM dd_ot ORDER BY user_n, created_at, n;

-- Which campaign, if any, an order used. The first rule that fits wins, with a fixed chance per order.
CREATE TEMP TABLE dd_odisc ON COMMIT DROP AS
SELECT s.order_n, s.user_n, s.code_key, c.type, c.value, c.max_off,
       CASE WHEN c.type = 'PERCENTAGE' THEN LEAST(round(s.total * c.value / 100, 2), COALESCE(c.max_off, 1e12))
            ELSE LEAST(c.value, s.total) END AS amount
FROM (
  SELECT o.n AS order_n, o.user_n, o.total,
         CASE WHEN o.status = 'CANCELLED' THEN NULL
              WHEN o.age_days BETWEEN 4 AND 10 AND o.total >= 30000 AND pg_temp.hf('d1' || o.n) < 0.50 THEN 'BLKFRI25'
              WHEN o.age_days <= 20 AND o.total >= 20000 AND pg_temp.hf('d2' || o.n) < 0.35 THEN 'DETTY15'
              WHEN o.age_days BETWEEN 62 AND 100 AND o.total >= 8000 AND pg_temp.hf('d3' || o.n) < 0.25 THEN 'B2SKUL10'
              WHEN o.age_days <= 2 AND o.total >= 10000 AND pg_temp.hf('d4' || o.n) < 0.50 THEN 'PAYDAY5'
              WHEN fo.order_n = o.n AND o.total >= 5000 AND pg_temp.hf('d5' || o.n) < 0.60 THEN 'FIRSTBUY10'
         END AS code_key
  FROM dd_ot o JOIN dd_first_order fo ON fo.user_n = o.user_n
) s
JOIN dd_campaign c ON c.key = s.code_key
WHERE s.code_key IS NOT NULL;

ANALYZE dd_odisc;

WITH ins AS (
  INSERT INTO orders (id, "orderNumber", status, "totalAmount", "discountAmount", "finalAmount", "discountCode", "stockRestored",
                      "createdAt", "updatedAt", "userId", "shippingAddress", "shippingAddressId")
  SELECT pg_temp.uid('order:' || o.n),
         'ORD-' || to_char(o.created_at, 'YYYYMMDD') || '-' || upper(substr(md5('ordno' || o.n), 1, 8)),
         o.status::"OrderStatus", o.total, COALESCE(d.amount, 0), o.total - COALESCE(d.amount, 0), d.code_key,
         o.status = 'CANCELLED',
         o.created_at,
         CASE o.status WHEN 'CONFIRMED'  THEN o.created_at + interval '5 minutes'
                       WHEN 'PROCESSING' THEN o.created_at + o.elapsed * 0.25
                       WHEN 'SHIPPED'    THEN o.created_at + o.elapsed * 0.5
                       WHEN 'DELIVERED'  THEN o.created_at + o.elapsed * 0.8
                       WHEN 'REFUNDED'   THEN o.created_at + o.elapsed * 0.93
                       ELSE o.created_at + interval '16 minutes' END,
         pg_temp.uid('user:' || o.user_n),
         a.full_name || ', ' || a.street || ', ' || a.city || ', ' || a.state || ', Nigeria (Tel: ' || a.phone || ')',
         a.id
  FROM dd_ot o
  JOIN dd_addr a ON a.user_n = o.user_n AND a.k = 1
  LEFT JOIN dd_odisc d ON d.order_n = o.n
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'orders', id FROM ins;

WITH ins AS (
  INSERT INTO order_items (id, quantity, "unitPrice", "totalPrice", "productSnapshot", "createdAt", "updatedAt",
                           "orderId", "productId", "vendorId", "variantId")
  SELECT pg_temp.uid('item:' || i.order_n || ':' || i.idx), i.qty, i.price, i.qty * i.price,
         jsonb_build_object('sku', i.sku, 'name', i.name, 'price', i.price::int),
         o.created_at, o.created_at,
         pg_temp.uid('order:' || i.order_n), pg_temp.uid('product:' || i.product_n), pg_temp.uid('vendor:' || i.vendor_n),
         CASE WHEN i.has_var THEN pg_temp.uid('variant:' || i.product_n || ':' || i.var_k) END
  FROM dd_oi i JOIN dd_ot o ON o.n = i.order_n
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'order_items', id FROM ins;

-- ── Status history: each step happens a fraction of the way from the order to now, so none is in the future ──
WITH ins AS (
  INSERT INTO order_status_history (id, "fromStatus", "toStatus", note, "createdAt", "orderId")
  SELECT pg_temp.uid('history:' || h.n || ':' || h.step), h.from_status::"OrderStatus", h.to_status::"OrderStatus", h.note, h.at,
         pg_temp.uid('order:' || h.n)
  FROM (
    SELECT n, 1 AS step, NULL AS from_status, 'PENDING' AS to_status, 'Order placed' AS note, created_at AS at FROM dd_ot
    UNION ALL SELECT n, 2, 'PENDING', 'CONFIRMED', 'Payment confirmed', created_at + interval '5 minutes'
      FROM dd_ot WHERE status <> 'CANCELLED'
    UNION ALL SELECT n, 3, 'CONFIRMED', 'PROCESSING', 'The store started preparing the order', created_at + elapsed * 0.25
      FROM dd_ot WHERE status IN ('PROCESSING', 'SHIPPED', 'DELIVERED', 'REFUNDED')
    UNION ALL SELECT n, 4, 'PROCESSING', 'SHIPPED', 'Handed to the dispatch rider', created_at + elapsed * 0.5
      FROM dd_ot WHERE status IN ('SHIPPED', 'DELIVERED', 'REFUNDED')
    UNION ALL SELECT n, 5, 'SHIPPED', 'DELIVERED', 'Delivered to the customer', created_at + elapsed * 0.8
      FROM dd_ot WHERE status IN ('DELIVERED', 'REFUNDED')
    UNION ALL SELECT n, 6, 'DELIVERED', 'REFUND_PENDING',
        pg_temp.pick(ARRAY['Refund requested: item not as described','Refund requested: arrived damaged','Refund requested: wrong item delivered','Refund requested: changed my mind'], 'rr' || n),
        created_at + elapsed * 0.85
      FROM dd_ot WHERE status = 'REFUNDED'
    UNION ALL SELECT n, 7, 'REFUND_PENDING', 'REFUNDED', 'Refund completed', created_at + elapsed * 0.93
      FROM dd_ot WHERE status = 'REFUNDED'
    UNION ALL SELECT n, 2, 'PENDING', 'CANCELLED', 'Payment window expired', created_at + interval '16 minutes'
      FROM dd_ot WHERE status = 'CANCELLED'
  ) h
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'order_status_history', id FROM ins;

WITH ins AS (
  INSERT INTO payments (id, amount, status, currency, "paymentMethod", "transactionId", "transactionReference",
                        "createdAt", "updatedAt", "userId", "orderId")
  SELECT pg_temp.uid('payment:' || o.n), o.total - COALESCE(d.amount, 0),
         (CASE o.status WHEN 'CANCELLED' THEN 'FAILED' WHEN 'REFUNDED' THEN 'REFUNDED' ELSE 'SUCCESS' END)::"PaymentStatus",
         'ngn', 'paystack',
         CASE WHEN o.status <> 'CANCELLED' THEN pg_temp.num('txn' || o.n, 1000000000, 8999999999)::text END,
         'nuts_' || md5('payref' || o.n),
         o.created_at, o.created_at + interval '5 minutes', pg_temp.uid('user:' || o.user_n), pg_temp.uid('order:' || o.n)
  FROM dd_ot o LEFT JOIN dd_odisc d ON d.order_n = o.n
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'payments', id FROM ins;

WITH ins AS (
  INSERT INTO payment_refunds (id, "paymentId", amount, status, "providerReference", "providerRefundId", "providerStatus",
                               "requestedByAdminId", "previousOrderStatus", attempts, "lastCheckedAt", "processedAt",
                               "createdAt", "updatedAt")
  SELECT pg_temp.uid('refund:' || o.n), pg_temp.uid('payment:' || o.n), o.total - COALESCE(d.amount, 0),
         'PROCESSED'::"PaymentRefundStatus", 'rf_' || md5('refund' || o.n),
         pg_temp.num('rfid' || o.n, 3000000000, 999999999)::text, 'processed',
         (SELECT id FROM admins ORDER BY "createdAt" LIMIT 1), 'DELIVERED'::"OrderStatus", 2,
         o.created_at + o.elapsed * 0.93, o.created_at + o.elapsed * 0.93, o.created_at + o.elapsed * 0.85, o.created_at + o.elapsed * 0.93
  FROM dd_ot o LEFT JOIN dd_odisc d ON d.order_n = o.n
  WHERE o.status = 'REFUNDED'
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'payment_refunds', id FROM ins;

-- ── Discount use: one row per use, a per-customer count, and each code's total ───────────────────
WITH ins AS (
  INSERT INTO discount_code_usages (id, "discountCodeId", "orderId", "userId", "discountAmount", "createdAt")
  SELECT pg_temp.uid('usage:' || d.order_n), pg_temp.uid('code:' || d.code_key), pg_temp.uid('order:' || d.order_n),
         pg_temp.uid('user:' || d.user_n), d.amount, o.created_at
  FROM dd_odisc d JOIN dd_ot o ON o.n = d.order_n
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'discount_code_usages', id FROM ins;

WITH ins AS (
  INSERT INTO discount_code_user_usage (id, "discountCodeId", "userId", "usageCount", "createdAt", "updatedAt")
  SELECT pg_temp.uid('userusage:' || d.code_key || ':' || d.user_n), pg_temp.uid('code:' || d.code_key), pg_temp.uid('user:' || d.user_n),
         count(*)::int, min(o.created_at), max(o.created_at)
  FROM dd_odisc d JOIN dd_ot o ON o.n = d.order_n
  GROUP BY d.code_key, d.user_n
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'discount_code_user_usage', id FROM ins;

UPDATE discount_codes dc SET "usageCount" = u.c
FROM (SELECT d.code_key, count(*)::int AS c FROM dd_odisc d GROUP BY d.code_key) u
WHERE dc.id = pg_temp.uid('code:' || u.code_key);

-- Some customers have claimed a code they have not used yet.
WITH ins AS (
  INSERT INTO discount_code_claims (id, "discountCodeId", "userId", status, "claimedAt", "expiresAt", "updatedAt")
  SELECT pg_temp.uid('claim:' || u.n), pg_temp.uid('code:' || CASE WHEN u.n % 2 = 0 THEN 'DETTY15' ELSE 'HARMATTAN10' END),
         pg_temp.uid('user:' || u.n), 'ACTIVE'::"DiscountClaimStatus", pg_temp.ago(1 + pg_temp.hf('cl' || u.n) * 8),
         pg_temp.ago(-(3 + pg_temp.hf('ce' || u.n) * 10)), pg_temp.ago(1)
  FROM dd_user u
  WHERE u.n % 8 = 3
    AND NOT EXISTS (SELECT 1 FROM dd_odisc d WHERE d.user_n = u.n AND d.code_key = CASE WHEN u.n % 2 = 0 THEN 'DETTY15' ELSE 'HARMATTAN10' END)
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'discount_code_claims', id FROM ins;
