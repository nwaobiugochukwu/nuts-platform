-- Development dataset: products, their variants, photos and stock history.
--
-- Every product is a variation of a product TYPE (dd_type) whose verified Cloudinary photos show that
-- type, so the name always matches the picture. A type becomes 20 products with different names, prices
-- and stores. A product is sold by a live store that sells that kind of goods (see dd_cat_group).

CREATE TEMP TABLE dd_color (i int, name text) ON COMMIT DROP;
INSERT INTO dd_color VALUES (1,'Matte Black'),(2,'Cloud White'),(3,'Sand Beige'),(4,'Navy Blue'),
                            (5,'Forest Green'),(6,'Wine Red'),(7,'Royal Blue'),(8,'Terracotta');

CREATE TEMP TABLE dd_vlive ON COMMIT DROP AS
SELECT n, grp, store_name, place, age_days,
       row_number() OVER (PARTITION BY grp ORDER BY n)::int AS rn,
       count(*) OVER (PARTITION BY grp)::int AS cnt
FROM dd_vendor WHERE n <= 57;

CREATE TEMP TABLE dd_prod0 ON COMMIT DROP AS
SELECT row_number() OVER (ORDER BY t.idx, k.k)::int AS n, k.k, t.idx AS type_idx, t.key AS type_key, t.title, t.category, t.kind,
       t.pmin, t.pmax, t.n_img, g.grp, vl.n AS vendor_n, vl.store_name, vl.place, vl.age_days AS vendor_age
FROM dd_type t
JOIN dd_cat_group g ON g.category = t.category
CROSS JOIN generate_series(1, 20) k(k)
JOIN dd_vlive vl ON vl.grp = g.grp AND vl.rn = 1 + (k.k + t.idx) % vl.cnt;

CREATE TEMP TABLE dd_prod1 ON COMMIT DROP AS
SELECT p.*,
       (ARRAY['Premium','Handcrafted','Classic','Modern','Authentic','Heritage','Everyday','Signature','Artisan','Royal',
              'Urban','Festive','Minimal','Rustic','Luxe','Compact','Pro','Lite','Elegant','Bold','Traditional','Deluxe',
              'Essential','Limited Edition'])[1 + (p.k * 7 + p.type_idx) % 24] || ' ' || p.title AS name,
       GREATEST(p.pmin, round(((p.pmin + power(pg_temp.hf('pp' || p.n), 2) * (p.pmax - p.pmin))::numeric) / 500) * 500) AS price,
       CASE WHEN pg_temp.hf('ps' || p.n) < 0.04 THEN 0
            WHEN pg_temp.hf('ps' || p.n) < 0.12 THEN 1 + floor(pg_temp.hf('ps2' || p.n) * 5)::int
            ELSE 10 + floor(power(pg_temp.hf('ps3' || p.n), 2) * 140)::int END AS stock_base,
       -- A listing is a little older than its store, never older: min(age, store age - 5 days), at least 20 days.
       LEAST(20 + pg_temp.hf('pa' || p.n) * 520, p.vendor_age - 5) AS age_days,
       (p.n % 211 = 0) AS is_deleted,
       (p.n % 97 = 0 OR p.n % 211 = 0) AS is_inactive,
       (SELECT id FROM categories c WHERE c.name = p.category LIMIT 1) AS category_id,
       upper(substr(p.store_name, 1, 1)) || upper(substr(split_part(p.store_name, ' ', 2), 1, 1)) || lpad(p.vendor_n::text, 2, '0')
         || '-' || upper(left(replace(p.type_key, '-', ''), 3)) || '-'
         || lpad((row_number() OVER (PARTITION BY p.vendor_n, upper(left(replace(p.type_key, '-', ''), 3)) ORDER BY p.n))::text, 3, '0') AS sku
FROM dd_prod0 p;

CREATE TEMP TABLE dd_prod ON COMMIT DROP AS
SELECT p.*, pg_temp.slug(p.name) || CASE WHEN row_number() OVER (PARTITION BY p.category_id, pg_temp.slug(p.name) ORDER BY p.n) > 1
         THEN '-' || row_number() OVER (PARTITION BY p.category_id, pg_temp.slug(p.name) ORDER BY p.n) ELSE '' END AS slug,
       p.kind <> 'none' AS has_var
FROM dd_prod1 p;

ANALYZE dd_prod;

-- ── Variants: the same shape the app writes, [{"name": "Size", "value": "M"}], keyed like size:m ────
CREATE TEMP TABLE dd_var ON COMMIT DROP AS
SELECT p.n AS product_n, o.ord::int AS k, p.type_key, p.n_img,
       CASE p.kind WHEN 'size' THEN 'Size' WHEN 'color' THEN 'Color' WHEN 'volume' THEN 'Volume' END AS opt_name,
       o.val AS opt_value,
       CASE WHEN pg_temp.hf('vs' || p.n || '-' || o.ord) < 0.04 THEN 0
            WHEN pg_temp.hf('vs' || p.n || '-' || o.ord) < 0.12 THEN 1 + floor(pg_temp.hf('vs2' || p.n || '-' || o.ord) * 5)::int
            ELSE 6 + floor(power(pg_temp.hf('vs3' || p.n || '-' || o.ord), 2) * 90)::int END AS stock
FROM dd_prod p
CROSS JOIN LATERAL unnest(
  CASE p.kind
    WHEN 'size' THEN CASE WHEN p.category = 'Footwear & Shoes' THEN ARRAY['40','41','42','43','44'] ELSE ARRAY['S','M','L','XL'] END
    WHEN 'color' THEN (SELECT array_agg(c.name ORDER BY j) FROM generate_series(0, 3) j JOIN dd_color c ON c.i = 1 + (p.n + j) % 8)
    WHEN 'volume' THEN ARRAY['50ml','100ml','250ml']
  END) WITH ORDINALITY AS o(val, ord)
WHERE p.has_var;

ANALYZE dd_var;

WITH ins AS (
  INSERT INTO products (id, name, description, sku, slug, "hasVariants", price, stock, "lowStockThreshold", "isActive",
                        "isDeleted", "createdAt", "updatedAt", "deletedAt", "categoryId", "vendorId")
  SELECT pg_temp.uid('product:' || p.n), p.name,
         p.title || ' from ' || p.store_name || '. '
           || pg_temp.pick(ARRAY['Made in small batches and quality-checked before it ships.',
                                 'Sourced from local suppliers and finished by hand in our workshop.',
                                 'Built to last, with attention to detail on every piece.',
                                 'A customer favourite, restocked regularly.',
                                 'Packed carefully so it arrives in perfect condition.',
                                 'Designed in Nigeria for everyday use.',
                                 'Each one is slightly different, which is part of its charm.',
                                 'Tested and approved by our team before we list it.'], 'pd' || p.n)
           || ' ' || replace(pg_temp.pick(ARRAY['Ships from {city} within 2 working days.',
                                                'Dispatched from our {city} store, delivery nationwide.',
                                                'Ready to ship from {city}.',
                                                'Fast dispatch to Lagos, Abuja and Port Harcourt.'], 'pe' || p.n), '{city}', p.place),
         p.sku, p.slug, p.has_var, p.price,
         -- A product with variants holds no stock itself; its variants do (the app enforces this, and so does a database constraint).
         CASE WHEN p.has_var THEN 0 ELSE p.stock_base END,
         CASE WHEN p.n % 20 = 0 THEN 10 WHEN p.n % 20 = 1 THEN 3 ELSE 5 END,
         NOT p.is_inactive, p.is_deleted,
         pg_temp.ago(p.age_days), pg_temp.ago(LEAST(p.age_days, 1 + pg_temp.hf('pu' || p.n) * p.age_days * 0.6)),
         CASE WHEN p.is_deleted THEN pg_temp.ago(LEAST(p.age_days, 5 + pg_temp.hf('pz' || p.n) * 60)) END,
         p.category_id, pg_temp.uid('vendor:' || p.vendor_n)
  FROM dd_prod p
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'products', id FROM ins;

WITH ins AS (
  INSERT INTO product_variants (id, options, "optionsKey", stock, images, "isActive", "isDeleted", "createdAt", "updatedAt", "productId")
  SELECT pg_temp.uid('variant:' || v.product_n || ':' || v.k),
         jsonb_build_array(jsonb_build_object('name', v.opt_name, 'value', v.opt_value)),
         lower(v.opt_name) || ':' || pg_temp.slug(v.opt_value), v.stock,
         ARRAY[(SELECT ti.url FROM dd_type_img ti WHERE ti.type_key = v.type_key AND ti.pos = ((v.k - 1) % v.n_img) + 1)],
         true, false, pg_temp.ago(p.age_days), pg_temp.ago(p.age_days - 1), pg_temp.uid('product:' || v.product_n)
  FROM dd_var v JOIN dd_prod p ON p.n = v.product_n
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'product_variants', id FROM ins;

WITH ins AS (
  INSERT INTO product_images (id, url, "altText", position, "isPrimary", "productId", "createdAt", "updatedAt")
  SELECT pg_temp.uid('image:' || p.n || ':' || j), ti.url, p.name || ' - image ' || (j + 1), j, j = 0,
         pg_temp.uid('product:' || p.n), pg_temp.ago(p.age_days), pg_temp.ago(p.age_days - 1)
  FROM dd_prod p
  CROSS JOIN generate_series(0, 2) j
  JOIN dd_type_img ti ON ti.type_key = p.type_key AND ti.pos = ((p.n + j) % p.n_img) + 1
  WHERE j < LEAST(p.n_img, 1 + p.n % 3)
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'product_images', id FROM ins;

-- ── Stock history: a stock-in, a restock and a count correction for about two products in five ──────
WITH ins AS (
  INSERT INTO stock_history (id, adjustment, "oldStockQuantity", "newStockQuantity", description, "productId", "createdBy", "createdAt")
  SELECT pg_temp.uid('stock:' || s.product_n || ':' || s.k), s.adj, s.old_qty, s.old_qty + s.adj, s.descr,
         pg_temp.uid('product:' || s.product_n), pg_temp.uid('vendor:' || s.vendor_n), pg_temp.ago(s.days)
  FROM (
    SELECT p.n AS product_n, p.vendor_n, k.k,
           CASE k.k WHEN 1 THEN 30 + floor(pg_temp.hf('h1' || p.n) * 120)::int
                    WHEN 2 THEN 20 + floor(pg_temp.hf('h2' || p.n) * 80)::int
                    ELSE -(1 + floor(pg_temp.hf('h3' || p.n) * 5)::int) END AS adj,
           CASE k.k WHEN 1 THEN 0
                    WHEN 2 THEN 30 + floor(pg_temp.hf('h1' || p.n) * 120)::int
                    ELSE 50 + floor(pg_temp.hf('h1' || p.n) * 120 + pg_temp.hf('h2' || p.n) * 80)::int END AS old_qty,
           CASE k.k WHEN 1 THEN 'Initial stock'
                    WHEN 2 THEN 'Restocked from supplier'
                    ELSE 'Stock count correction' END AS descr,
           p.age_days * (1 - (k.k - 1) * 0.3) - 1 AS days
    FROM dd_prod p CROSS JOIN generate_series(1, 3) k(k)
    WHERE p.n % 5 < 2 AND k.k <= 1 + p.n % 3
  ) s
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'stock_history', id FROM ins;

-- The later steps look products up by id; give the planner their real size.
ANALYZE products;
