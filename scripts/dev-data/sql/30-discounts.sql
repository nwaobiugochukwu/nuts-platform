-- Development dataset: discount codes. A handful of platform campaigns (running, ended and upcoming)
-- and a code for about a third of the stores. Names avoid the codes that already exist in the database.
-- How often each is used is set later, from the orders that use it.

CREATE TEMP TABLE dd_campaign (key text, descr text, type text, value numeric, max_off numeric, min_order numeric,
                               per_user int, first_only boolean, auto boolean, starts_days numeric, ends_days numeric,
                               by_category boolean) ON COMMIT DROP;
-- starts_days / ends_days count days back from now; a negative number is in the future.
INSERT INTO dd_campaign VALUES
  ('FIRSTBUY10',  'Welcome gift: 10% off your first order, up to N3,000',                'PERCENTAGE', 10, 3000,  5000,  1, true,  false, 400, NULL,  false),
  ('DETTY15',     'Detty December: 15% off orders over N20,000, up to N10,000',          'PERCENTAGE', 15, 10000, 20000, 2, false, false, 20,  -25,   false),
  ('BLKFRI25',    'Black Friday: 25% off orders over N30,000, up to N25,000',            'PERCENTAGE', 25, 25000, 30000, 1, false, false, 10,  4,     false),
  ('PAYDAY5',     'Payday treat: 5% off automatically on orders over N10,000',           'PERCENTAGE', 5,  2000,  10000, 3, false, true,  2,   -5,    false),
  ('HARMATTAN10', 'Harmattan skin care: 10% off skincare and beauty products',           'PERCENTAGE', 10, NULL,  0,     2, false, false, 8,   -40,   true),
  ('NEWYEAR2K',   'New Year: N2,000 off orders over N15,000',                            'FIXED',      2000, NULL, 15000, 1, false, false, -10, -40,   false),
  ('B2SKUL10',    'Back to school: 10% off, up to N5,000',                               'PERCENTAGE', 10, 5000,  8000,  1, false, false, 100, 62,    false);

WITH ins AS (
  INSERT INTO discount_codes (id, code, description, type, value, "maxDiscountAmount", "minOrderAmount", "usageLimit", "usageCount",
                              "isActive", "startsAt", "expiresAt", "createdAt", "updatedAt", "vendorId", platformwide, scope,
                              "perUserUsageLimit", "firstOrderOnly", stackable, "autoApply", "applicableCategoryIds")
  SELECT pg_temp.uid('code:' || c.key), c.key, replace(c.descr, 'N', '₦'), c.type::"DiscountCodeType", c.value, c.max_off, c.min_order,
         NULL, 0, true,
         pg_temp.ago(c.starts_days), CASE WHEN c.ends_days IS NULL THEN NULL ELSE pg_temp.ago(c.ends_days) END,
         pg_temp.ago(GREATEST(c.starts_days, 0) + 5), localtimestamp, NULL, NOT c.by_category, 'PLATFORM'::"DiscountCodeScope",
         c.per_user, c.first_only, false, c.auto,
         CASE WHEN c.by_category
              THEN (SELECT array_agg(id) FROM categories WHERE name IN ('Skincare & Organics', 'Beauty & Personal Care'))
              ELSE '{}'::text[] END
  FROM dd_campaign c
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'discount_codes', id FROM ins;

-- Store codes: every third live store has one. Even-numbered stores give 10% off; the others give N1,500
-- off an order over N10,000.
CREATE TEMP TABLE dd_vcode ON COMMIT DROP AS
SELECT x.*, row_number() OVER (PARTITION BY x.code ORDER BY x.n) AS dup
FROM (
  SELECT v.n, v.store_name, v.age_days,
         (SELECT string_agg(upper(left(w, 1)), '') FROM regexp_split_to_table(regexp_replace(v.store_name, '[^A-Za-z ]', '', 'g'), ' ') w)
           || CASE WHEN v.n % 2 = 0 THEN '10' ELSE '1500' END AS code,
         v.n % 2 = 0 AS percent
  FROM dd_vendor v WHERE v.n <= 57 AND v.n % 3 = 1
) x;

WITH ins AS (
  INSERT INTO discount_codes (id, code, description, type, value, "maxDiscountAmount", "minOrderAmount", "usageLimit", "usageCount",
                              "isActive", "startsAt", "expiresAt", "createdAt", "updatedAt", "vendorId", platformwide, scope,
                              "perUserUsageLimit", "firstOrderOnly", stackable, "autoApply")
  SELECT pg_temp.uid('vcode:' || c.n),
         c.code || CASE WHEN c.dup > 1 THEN c.n::text ELSE '' END,
         CASE WHEN c.percent THEN '10% off everything at ' || c.store_name
              ELSE '₦1,500 off orders over ₦10,000 at ' || c.store_name END,
         (CASE WHEN c.percent THEN 'PERCENTAGE' ELSE 'FIXED' END)::"DiscountCodeType",
         CASE WHEN c.percent THEN 10 ELSE 1500 END, CASE WHEN c.percent THEN 5000 END, CASE WHEN c.percent THEN 0 ELSE 10000 END,
         CASE WHEN c.n % 6 = 1 THEN 100 END, 0, true,
         pg_temp.ago(LEAST(30 + pg_temp.hf('vs' || c.n) * 60, c.age_days - 1)),
         pg_temp.ago(-(30 + pg_temp.hf('ve' || c.n) * 90)),
         pg_temp.ago(LEAST(40 + pg_temp.hf('vs' || c.n) * 60, c.age_days - 1)), localtimestamp,
         pg_temp.uid('vendor:' || c.n), false, 'VENDOR'::"DiscountCodeScope", 1, false, false, false
  FROM dd_vcode c
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'discount_codes', id FROM ins;
