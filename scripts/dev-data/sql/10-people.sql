-- Development dataset: stores, customers, their addresses and referral codes.

-- ── Stores: 60. 1-57 are live; 58-60 are waiting for admin approval. Store n sells one kind of goods
--    (n mod 5): fashion, beauty, food, home and craft, or technology. Store 1 is the demo store.
CREATE TEMP TABLE dd_noun (grp int, i int, noun text) ON COMMIT DROP;
INSERT INTO dd_noun
SELECT v.grp, t.ord::int, t.n
FROM (VALUES
  (0, ARRAY['Fashion House','Wears','Couture','Threads','Atelier','Style Hub']),
  (1, ARRAY['Naturals','Glow Lab','Beauty Essentials','Botanicals','Skin Studio','Scent House']),
  (2, ARRAY['Spice Market','Pantry','Foods','Harvest Kitchen','Gourmet Stores','Tea & Spice Co.']),
  (3, ARRAY['Home & Living','Crafts','Arts & Heritage','Interiors','Workshop','Decor Studio']),
  (4, ARRAY['Tech Gadgets','Electronics','Digital Hub','Power Solutions','Gadget Store','Smart Tech'])
) v(grp, arr), unnest(v.arr) WITH ORDINALITY AS t(n, ord);

CREATE TEMP TABLE dd_desc (grp int, i int, txt text) ON COMMIT DROP;
INSERT INTO dd_desc
SELECT v.grp, t.ord::int, t.n
FROM (VALUES
  (0, ARRAY['Contemporary and traditional wear, cut and finished by our own tailors in {city}.',
            'Everyday and occasion fashion made in {city}, from Ankara prints to hand-woven aso-oke.',
            'A {city} fashion house for people who like their clothes well made and a little bold.']),
  (1, ARRAY['Skin, hair and body care made from ingredients we source ourselves, packed in {city}.',
            'Small-batch beauty products from {city}: shea, black soap, oils and fragrances.',
            'Natural self-care from {city}, made without harsh chemicals and tested on ourselves first.']),
  (2, ARRAY['Spices, teas and pantry staples bought directly from farmers and packed fresh in {city}.',
            'A {city} pantry of local ingredients: peppers, seasonings, grains and teas.',
            'Fresh-packed Nigerian ingredients from {city}, shipped nationwide.']),
  (3, ARRAY['Handmade furniture, pottery and decor from {city} workshops, made to last.',
            'Home pieces and heritage crafts by {city} artisans, each one finished by hand.',
            'Furniture, brassware and decor from {city}: traditional craft for modern homes.']),
  (4, ARRAY['Phones, audio and power accessories from {city}, all tested before they ship.',
            'Everyday gadgets and solar power accessories, supplied and supported from {city}.',
            'Electronics and smart accessories from {city} with a warranty on every item.'])
) v(grp, arr), unnest(v.arr) WITH ORDINALITY AS t(n, ord);

CREATE TEMP TABLE dd_vendor ON COMMIT DROP AS
SELECT v.*, pg_temp.slug(v.store_name) AS slug,
       regexp_replace(lower(v.store_name), '[^a-z0-9]', '', 'g') AS compact
FROM (
  SELECT g AS n, g % 5 AS grp, p.place || ' ' || nn.noun AS store_name, p.place,
         f.n AS first_name, l.n AS last_name, 60 + pg_temp.hf('va' || g) * 500 AS age_days
  FROM generate_series(1, 60) g
  CROSS JOIN LATERAL (SELECT (ARRAY['Ikeja','Lekki','Yaba','Surulere','Ikoyi','Abuja','Wuse','Maitama','Garki',
         'Enugu','Onitsha','Owerri','Asaba','Warri','Calabar','Uyo','Ibadan','Abeokuta','Ilorin','Oyo','Akure',
         'Jos','Kaduna','Sokoto','Maiduguri','Port Harcourt','Awka','Nsukka','Osogbo','Ondo'])
         [1 + ((g * 7 + CASE WHEN g > 30 THEN 11 ELSE 0 END) % 30)] AS place) p
  JOIN dd_noun nn ON nn.grp = g % 5 AND nn.i = 1 + (g / 5) % 6
  JOIN dd_first f ON f.i = 1 + (g * 17) % (SELECT count(*) FROM dd_first)
  JOIN dd_last l ON l.i = 1 + (g * 29) % (SELECT count(*) FROM dd_last)
) v;

DO $$ BEGIN
  IF (SELECT count(DISTINCT slug) FROM dd_vendor) <> 60 THEN
    RAISE EXCEPTION 'Generated store names are not unique';
  END IF;
  IF EXISTS (SELECT 1 FROM vendors WHERE "storeSlug" IN (SELECT slug FROM dd_vendor)) THEN
    RAISE EXCEPTION 'A generated store name clashes with a store that already exists';
  END IF;
END $$;

WITH ins AS (
  INSERT INTO vendors (id, email, password, "storeName", "storeSlug", "storeDescription", "businessPhone", "businessEmail",
                       "isVerified", "isActive", "isApproved", "firstName", "lastName", phone, "createdAt", "updatedAt",
                       "storeLogoUrl", "storeLogoAltText")
  SELECT pg_temp.uid('vendor:' || v.n),
         CASE WHEN v.n = 1 THEN 'demo.vendor@nuts.example' ELSE 'vendor.' || v.compact || '@vendors.example' END,
         CASE WHEN v.n = 1 THEN NULLIF(:'pw_hash', '') END,
         v.store_name, v.slug,
         replace((SELECT txt FROM dd_desc d WHERE d.grp = v.grp AND d.i = 1 + floor(pg_temp.hf('vd' || v.n) * 3)::int), '{city}', v.place),
         '+234' || pg_temp.pick(ARRAY['803','806','810','813','816','703','706','802','808','812','901','907'], 'vb' || v.n)
                || lpad(floor(pg_temp.hf('vc' || v.n) * 10000000)::int::text, 7, '0'),
         'hello@' || v.compact || '.example',
         v.n % 3 <> 0, true, v.n <= 57, v.first_name, v.last_name,
         '+234' || pg_temp.pick(ARRAY['803','806','810','813','816','703','706','802','808','812','901','907'], 'vp' || v.n)
                || lpad(floor(pg_temp.hf('vq' || v.n) * 10000000)::int::text, 7, '0'),
         pg_temp.ago(v.age_days), pg_temp.ago(v.age_days - 1),
         (SELECT url FROM dd_logo WHERE idx = 1 + v.n % NULLIF((SELECT count(*) FROM dd_logo), 0)),
         v.store_name || ' logo'
  FROM dd_vendor v
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'vendors', id FROM ins;

ANALYZE dd_vendor;

-- ── Customers: 3,200. Customer 1 is the demo customer. Every (first, last) pair is different. ────
CREATE TEMP TABLE dd_user ON COMMIT DROP AS
SELECT x.*, row_number() OVER (PARTITION BY x.first_name, x.last_name ORDER BY x.n) AS dup
FROM (
  SELECT g AS n, f.n AS first_name, l.n AS last_name,
         (ARRAY['gmail.example','gmail.example','gmail.example','yahoo.example','outlook.example','icloud.example'])
           [1 + floor(pg_temp.hf('ud' || g) * 6)::int] AS domain,
         10 + power(pg_temp.hf('ua' || g), 1.5) * 460 AS age_days
  FROM generate_series(1, 3200) g
  JOIN dd_first f ON f.i = 1 + ((g * 4999) % 9216) % (SELECT count(*) FROM dd_first)
  JOIN dd_last  l ON l.i = 1 + ((g * 4999) % 9216) / (SELECT count(*) FROM dd_first)
) x;

WITH ins AS (
  INSERT INTO users (id, email, password, role, "isActive", "firstName", "lastName", phone, "createdAt", "updatedAt", "isEmailVerified")
  SELECT pg_temp.uid('user:' || u.n),
         CASE WHEN u.n = 1 THEN 'demo.customer@nuts.example'
              ELSE lower(u.first_name) || '.' || lower(u.last_name) || CASE WHEN u.dup > 1 THEN u.dup::text ELSE '' END || '@' || u.domain END,
         CASE WHEN u.n = 1 THEN NULLIF(:'pw_hash', '') END,
         'USER'::"ROLE", true, u.first_name, u.last_name,
         '+234' || pg_temp.pick(ARRAY['803','805','806','810','813','814','816','703','706','708','802','808','812','901','902','907'], 'up' || u.n)
                || lpad(floor(pg_temp.hf('uq' || u.n) * 10000000)::int::text, 7, '0'),
         pg_temp.ago(u.age_days), pg_temp.ago(u.age_days - 1), pg_temp.hf('ue' || u.n) < 0.93 OR u.n = 1
  FROM dd_user u
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'users', id FROM ins;

ANALYZE dd_user;

-- ── Addresses: everyone has a default; about one in five has a second, often for someone else. ────
CREATE TEMP TABLE dd_addr ON COMMIT DROP AS
SELECT pg_temp.uid('address:' || u.n || ':' || k.k) AS id, u.n AS user_n, k.k AS k,
       CASE WHEN k.k = 1 THEN u.first_name || ' ' || u.last_name
            ELSE f2.n || ' ' || l2.n END AS full_name,
       p.city, p.state,
       (1 + floor(pg_temp.hf('ah' || u.n || '-' || k.k) * 95))::int || ' '
         || p.streets[1 + floor(pg_temp.hf('as' || u.n || '-' || k.k) * array_length(p.streets, 1))::int] AS street,
       CASE WHEN k.k = 1 THEN '+234' || pg_temp.pick(ARRAY['803','805','806','810','813','814','816','703','706','708','802','808','812','901','902','907'], 'up' || u.n)
                                     || lpad(floor(pg_temp.hf('uq' || u.n) * 10000000)::int::text, 7, '0')
            ELSE '+234' || pg_temp.pick(ARRAY['803','806','810','813','816','802','808','812'], 'ap' || u.n)
                        || lpad(floor(pg_temp.hf('aq' || u.n) * 10000000)::int::text, 7, '0') END AS phone
FROM dd_user u
CROSS JOIN generate_series(1, 2) k(k)
CROSS JOIN LATERAL (SELECT pg_temp.hf('ar' || u.n || '-' || k.k) * 100 AS r) rr
JOIN dd_place p ON rr.r >= p.lo AND rr.r < p.hi
JOIN dd_first f2 ON f2.i = 1 + floor(pg_temp.hf('af' || u.n) * (SELECT count(*) FROM dd_first))::int
JOIN dd_last  l2 ON l2.i = 1 + floor(pg_temp.hf('al' || u.n) * (SELECT count(*) FROM dd_last))::int
WHERE k.k = 1 OR pg_temp.hf('a2' || u.n) < 0.22;

ANALYZE dd_addr;

WITH ins AS (
  INSERT INTO shipping_addresses (id, full_name, phone, street, city, state, country, "isDefault", "createdAt", "updatedAt", "userId")
  SELECT a.id, a.full_name, a.phone, a.street, a.city, a.state, 'Nigeria', a.k = 1,
         pg_temp.ago(u.age_days - 0.1), pg_temp.ago(u.age_days - 0.1), pg_temp.uid('user:' || a.user_n)
  FROM dd_addr a JOIN dd_user u ON u.n = a.user_n
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'shipping_addresses', id FROM ins;

-- ── Referrals: 700 customers have a code; 200 later customers signed up with one. ───────────────
WITH ins AS (
  INSERT INTO referral_codes (id, code, "userId", "createdAt")
  SELECT pg_temp.uid('refcode:' || u.n), upper(u.first_name) || lpad(u.n::text, 3, '0'),
         pg_temp.uid('user:' || u.n), pg_temp.ago(u.age_days - 1)
  FROM dd_user u WHERE u.n <= 700
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'referral_codes', id FROM ins;

WITH ins AS (
  INSERT INTO referrals (id, "referralCodeId", "referrerId", "referredUserId", "rewardGranted", "createdAt")
  SELECT pg_temp.uid('referral:' || u.n), pg_temp.uid('refcode:' || (1 + u.n % 700)), pg_temp.uid('user:' || (1 + u.n % 700)),
         pg_temp.uid('user:' || u.n), u.n % 3 = 0, pg_temp.ago(u.age_days - 0.5)
  FROM dd_user u WHERE u.n BETWEEN 701 AND 900
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'referrals', id FROM ins;
