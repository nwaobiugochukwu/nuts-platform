-- Development dataset: vendor wallets and their ledger, built the way the app builds them.
--
--   payment received  -> SALE credit:        pending += earning, lifetime += earning
--   order delivered   -> COMMISSION credit:  pending -= earning, balance += earning
--   order refunded    -> REFUND debit:       pending -= earning, lifetime -= earning
-- A store earns 85% of what it sold (VENDOR_COMMISSION_RATE). Only platform-funded discounts are used on
-- these orders, so the store's earning is 85% of the full price of its items.

CREATE TEMP TABLE dd_ov ON COMMIT DROP AS
SELECT i.order_n, i.vendor_n, o.status, o.created_at, o.elapsed, round(sum(i.qty * i.price) * 0.85, 2) AS earning
FROM dd_oi i JOIN dd_ot o ON o.n = i.order_n
WHERE o.status <> 'CANCELLED'
GROUP BY i.order_n, i.vendor_n, o.status, o.created_at, o.elapsed;

CREATE TEMP TABLE dd_vsum ON COMMIT DROP AS
SELECT vendor_n,
       COALESCE(sum(earning) FILTER (WHERE status IN ('CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED')), 0) AS lifetime,
       COALESCE(sum(earning) FILTER (WHERE status IN ('CONFIRMED', 'PROCESSING', 'SHIPPED')), 0) AS pending,
       COALESCE(sum(earning) FILTER (WHERE status = 'DELIVERED'), 0) AS settled
FROM dd_ov GROUP BY vendor_n;

-- A store with real settled earnings has taken some of it out: up to three payouts, in whole N5,000s,
-- never more than 70% of what has settled, so the balance can not go negative.
CREATE TEMP TABLE dd_wd ON COMMIT DROP AS
SELECT s.vendor_n, k.k,
       (floor(s.settled * 0.7 / LEAST(3, floor(s.settled / 150000)::int) / 5000) * 5000) AS amount
FROM dd_vsum s
CROSS JOIN generate_series(1, 3) k(k)
WHERE s.settled >= 150000 AND k.k <= LEAST(3, floor(s.settled / 150000)::int);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM dd_vsum WHERE lifetime >= 99999999.99) THEN
    RAISE EXCEPTION 'A store would earn more than the wallet columns (decimal 10,2) can hold';
  END IF;
END $$;

WITH ins AS (
  INSERT INTO vendor_wallets (id, "vendorId", balance, "pendingBalance", "lifetimeEarnings", "createdAt", "updatedAt")
  SELECT pg_temp.uid('wallet:' || v.n), pg_temp.uid('vendor:' || v.n),
         COALESCE(s.settled, 0) - COALESCE((SELECT sum(w.amount) FROM dd_wd w WHERE w.vendor_n = v.n), 0),
         COALESCE(s.pending, 0), COALESCE(s.lifetime, 0),
         pg_temp.ago(v.age_days - 0.1), localtimestamp
  FROM dd_vendor v LEFT JOIN dd_vsum s ON s.vendor_n = v.n
  WHERE v.n <= 57
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'vendor_wallets', id FROM ins;

WITH ins AS (
  INSERT INTO wallet_transactions (id, amount, type, reason, reference_id, vendor_wallet_id, "createdAt")
  SELECT pg_temp.uid('wtx:' || t.kind || ':' || t.order_n || ':' || t.vendor_n), t.amount, t.type::"WalletTransactionType",
         t.reason::"WalletTransactionReason", pg_temp.uid('order:' || t.order_n), pg_temp.uid('wallet:' || t.vendor_n), t.at
  FROM (
    SELECT 'sale' AS kind, order_n, vendor_n, earning AS amount, 'CREDIT' AS type, 'SALE' AS reason, created_at + interval '5 minutes' AS at
      FROM dd_ov
    UNION ALL SELECT 'commission', order_n, vendor_n, earning, 'CREDIT', 'COMMISSION', created_at + elapsed * 0.8
      FROM dd_ov WHERE status = 'DELIVERED'
    UNION ALL SELECT 'refund', order_n, vendor_n, earning, 'DEBIT', 'REFUND', created_at + elapsed * 0.93
      FROM dd_ov WHERE status = 'REFUNDED'
  ) t
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'wallet_transactions', id FROM ins;

WITH ins AS (
  INSERT INTO wallet_transactions (id, amount, type, reason, reference_id, vendor_wallet_id, "createdAt")
  SELECT pg_temp.uid('wtx:withdrawal:' || w.vendor_n || ':' || w.k), w.amount, 'DEBIT'::"WalletTransactionType",
         'WITHDRAWAL'::"WalletTransactionReason", 'WD-' || lpad(w.vendor_n::text, 3, '0') || '-' || w.k,
         pg_temp.uid('wallet:' || w.vendor_n), pg_temp.ago(14 * w.k)
  FROM dd_wd w
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'wallet_transactions', id FROM ins;
