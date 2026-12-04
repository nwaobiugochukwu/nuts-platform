-- Development dataset: shared setup (helpers, the load registry, names and places).
-- Loaded together with the other files in this folder by ../run.sh, in ONE transaction.
--
-- Nothing here runs application code: no email, queue event, workflow or payment call is made.
-- Every row loaded is recorded in dev_data.loaded_rows, so ../unload.sql removes exactly those rows
-- without anything visible (a prefix, a tag, a marker word) in the data itself.

\if :{?pw_hash}
\else
\set pw_hash ''
\endif

SET LOCAL synchronous_commit = off;

-- A repeatable pseudo-random number in [0, 1) for a key: the same key always gives the same number.
CREATE FUNCTION pg_temp.hf(k text) RETURNS double precision LANGUAGE sql IMMUTABLE AS
$$ SELECT (abs(hashtext(k)::bigint) % 1000003) / 1000003.0 $$;

CREATE FUNCTION pg_temp.ago(days double precision) RETURNS timestamp LANGUAGE sql STABLE AS
$$ SELECT localtimestamp - days * interval '1 day' $$;

-- A repeatable, valid version-4 UUID for a key (so reloading gives the same ids, and a UUID check passes).
-- One plain expression, so Postgres inlines it: a subquery here made every call cost as much as a function call.
CREATE FUNCTION pg_temp.uid(k text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT substr(md5('nuts-dev-data:' || k), 1, 8) || '-' || substr(md5('nuts-dev-data:' || k), 9, 4) || '-4'
         || substr(md5('nuts-dev-data:' || k), 14, 3) || '-'
         || (ARRAY['8', '9', 'a', 'b'])[1 + (('x' || substr(md5('nuts-dev-data:' || k), 17, 1))::bit(4)::int % 4)]
         || substr(md5('nuts-dev-data:' || k), 18, 3) || '-' || substr(md5('nuts-dev-data:' || k), 21, 12)
$$;

-- A repeatable whole number in [base, base + span) for a key, spread over the whole range (a 32-bit slice of
-- the hash), so that thousands of them are practically never equal, unlike pg_temp.hf, which has ~1M values.
CREATE FUNCTION pg_temp.num(k text, base bigint, span bigint) RETURNS bigint LANGUAGE sql IMMUTABLE AS
$$ SELECT base + abs(('x' || substr(md5(k), 1, 8))::bit(32)::bigint) % span $$;

CREATE FUNCTION pg_temp.slug(t text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT trim(both '-' from regexp_replace(lower(replace(replace(t, '''', ''), '’', '')), '[^a-z0-9]+', '-', 'g')) $$;

-- An element of an array, chosen by key.
CREATE FUNCTION pg_temp.pick(arr text[], k text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT arr[1 + floor(pg_temp.hf(k) * array_length(arr, 1))::int] $$;

-- The registry lives outside the public schema, so Prisma never sees it and migrations ignore it.
CREATE SCHEMA IF NOT EXISTS dev_data;
CREATE TABLE IF NOT EXISTS dev_data.loaded_rows (
  table_name text NOT NULL,
  row_id     text NOT NULL,
  PRIMARY KEY (table_name, row_id)
);

-- ── Names ─────────────────────────────────────────────────────────────────────────────────────────
CREATE TEMP TABLE dd_first ON COMMIT DROP AS
SELECT ord::int AS i, n FROM unnest(ARRAY[
  'Chinedu','Amaka','Tunde','Ngozi','Ibrahim','Funke','Emeka','Aisha','Obinna','Zainab','Chioma','Segun',
  'Fatima','Kelechi','Bola','Yusuf','Ifeoma','Damilola','Musa','Adaeze','Tobi','Hauwa','Oluwaseun','Temitope',
  'Chiamaka','Uche','Nneka','Femi','Kemi','Sade','Wale','Yetunde','Ayodele','Folake','Gbenga','Halima',
  'Idris','Jide','Kunle','Lola','Mariam','Nonso','Ogechi','Peter','Rasheed','Sola','Titilayo','Ugochukwu',
  'Victoria','Yemi','Zubair','Abiola','Blessing','Chidi','Dayo','Efe','Folasade','Goodluck','Habiba','Ikenna',
  'Joke','Kayode','Latifat','Maryam','Ngozika','Olamide','Precious','Quadri','Remi','Simi','Tolu','Uzoma',
  'Vivian','Wasiu','Yinka','Zara','Amina','Bashir','Chukwuma','Dare','Esther','Faith','Gloria','Hassan',
  'Ifeanyi','Jumoke','Kingsley','Lawal','Michael','Nkechi','Osas','Patience','Ronke','Samuel','Tosin','Umar'
]) WITH ORDINALITY AS t(n, ord);

CREATE TEMP TABLE dd_last ON COMMIT DROP AS
SELECT ord::int AS i, n FROM unnest(ARRAY[
  'Okafor','Adeyemi','Bello','Eze','Nwosu','Balogun','Ogunleye','Mohammed','Okeke','Abubakar','Okonkwo','Adebayo',
  'Sani','Nnamdi','Olawale','Garba','Chukwu','Akinola','Danjuma','Ibe','Afolabi','Aliyu','Anyanwu','Babatunde',
  'Egbuna','Fashola','Gbadamosi','Hassan','Igwe','Jibril','Kalu','Lawal','Madu','Nwachukwu','Obi','Ojo',
  'Okoro','Olatunji','Onyeka','Oyebanji','Salami','Tijani','Udoh','Umeh','Yakubu','Adewale','Bakare','Dosunmu',
  'Ekwueme','Folarin','Ibrahim','Johnson','Kuti','Lamidi','Musa','Nwankwo','Ogundipe','Olumide','Osagie','Owolabi',
  'Usman','Williams','Yusuf','Adeleke','Agu','Ajayi','Alabi','Amadi','Bankole','Dike','Edet','Fagbemi',
  'Idowu','Jegede','Kolawole','Mbah','Nwafor','Odukoya','Ogbu','Oladipo','Onwuka','Opara','Sanusi','Taiwo',
  'Uzor','Wada','Zubairu','Adigun','Bamidele','Eboh','Ikpe','Nzeribe','Obasi','Chukwuemeka','Anene','Ogunbanjo'
]) WITH ORDINALITY AS t(n, ord);

-- ── Places: where customers live. `lo`/`hi` cut 0..100 into slices sized by `w`, for a weighted pick. ──
CREATE TEMP TABLE dd_place (city text, state text, w int, streets text[], lo numeric, hi numeric) ON COMMIT DROP;
INSERT INTO dd_place (city, state, w, streets) VALUES
  ('Ikeja',          'Lagos',        8, ARRAY['Allen Avenue','Opebi Road','Obafemi Awolowo Way','Adeniyi Jones Avenue']),
  ('Lekki',          'Lagos',        9, ARRAY['Admiralty Way','Lekki Phase 1','Fola Osibo Street','Freedom Way']),
  ('Yaba',           'Lagos',        5, ARRAY['Herbert Macaulay Way','Commercial Avenue','Tejuosho Road']),
  ('Surulere',       'Lagos',        5, ARRAY['Bode Thomas Street','Adeniran Ogunsanya Street','Ojuelegba Road']),
  ('Ikoyi',          'Lagos',        3, ARRAY['Awolowo Road','Bourdillon Road','Glover Road']),
  ('Victoria Island','Lagos',        3, ARRAY['Adeola Odeku Street','Akin Adesola Street','Ahmadu Bello Way']),
  ('Ajah',           'Lagos',        4, ARRAY['Lekki-Epe Expressway','Abraham Adesanya Road','Sangotedo Road']),
  ('Gbagada',        'Lagos',        3, ARRAY['Gbagada Phase 1','Ifako Road','Diya Street']),
  ('Maitama',        'Abuja',        4, ARRAY['Aguiyi Ironsi Street','Gana Street','Ibrahim Babangida Boulevard']),
  ('Wuse 2',         'Abuja',        4, ARRAY['Adetokunbo Ademola Crescent','Libreville Street','Aminu Kano Crescent']),
  ('Gwarinpa',       'Abuja',        4, ARRAY['3rd Avenue','5th Avenue','Kafe Road']),
  ('Garki',          'Abuja',        3, ARRAY['Area 11 Road','Ahmadu Bello Way','Moshood Abiola Way']),
  ('Port Harcourt',  'Rivers',       7, ARRAY['Aba Road','Trans-Amadi Road','Olu Obasanjo Road','Peter Odili Road']),
  ('Ibadan',         'Oyo',          5, ARRAY['Bodija Road','Ring Road','Challenge Road','Ring Road Estate']),
  ('Kano',           'Kano',         5, ARRAY['Zoo Road','Nasarawa GRA Road','Murtala Mohammed Way']),
  ('Enugu',          'Enugu',        4, ARRAY['Independence Layout','Ogui Road','Zik Avenue']),
  ('Kaduna',         'Kaduna',       3, ARRAY['Ahmadu Bello Way','Kachia Road','Constitution Road']),
  ('Benin City',     'Edo',          3, ARRAY['Ring Road','Sapele Road','Akpakpava Street']),
  ('Owerri',         'Imo',          3, ARRAY['Douglas Road','Egbu Road','Wetheral Road']),
  ('Abeokuta',       'Ogun',         2, ARRAY['Oke-Ilewo Road','Kuto Road','Lafenwa Road']),
  ('Jos',            'Plateau',      2, ARRAY['Rayfield Road','Bauchi Road','Ahmadu Bello Way']),
  ('Asaba',          'Delta',        1, ARRAY['Nnebisi Road','Cable Point Road']),
  ('Uyo',            'Akwa Ibom',    1, ARRAY['Aka Road','Abak Road']),
  ('Ilorin',         'Kwara',        1, ARRAY['Ibrahim Taiwo Road','Tanke Road']);

UPDATE dd_place p SET lo = c.lo, hi = c.hi
FROM (SELECT city, (sum(w) OVER (ORDER BY city, w) - w) * 100.0 / sum(w) OVER () AS lo,
             sum(w) OVER (ORDER BY city, w) * 100.0 / sum(w) OVER () AS hi FROM dd_place) c
WHERE p.city = c.city;

-- ── Groups: which kind of store sells which categories ───────────────────────────────────────────
CREATE TEMP TABLE dd_cat_group (category text, grp int) ON COMMIT DROP;
INSERT INTO dd_cat_group VALUES
  ('Fashion & Apparel', 0), ('Men''s Clothing', 0), ('Women''s Clothing', 0), ('Footwear & Shoes', 0),
  ('Bags & Accessories', 0), ('Traditional Jewelry', 0),
  ('Skincare & Organics', 1), ('Beauty & Personal Care', 1), ('Artisanal Fragrances', 1),
  ('Gourmet Spices & Seasonings', 2), ('Organic Pantry & Teas', 2), ('Food & Groceries', 2),
  ('Handmade Furniture', 3), ('Home Decor', 3), ('Home & Living', 3), ('Pottery & Kitchenware', 3),
  ('Bronze & Brass Art', 3), ('Artisan Crafts & Heritage', 3),
  ('Electronics & Gadgets', 4), ('Audio & Headphones', 4), ('Smart Wearables', 4), ('Power & Solar Accessories', 4);

-- The product types and their verified Cloudinary photos (dd_type, dd_type_img, dd_logo).
-- @@CATALOG@@  (replaced by run.sh with catalog.sql)

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM dd_type t WHERE NOT EXISTS (SELECT 1 FROM dd_cat_group g WHERE g.category = t.category)) THEN
    RAISE EXCEPTION 'A product type belongs to a category that no store group sells (update dd_cat_group)';
  END IF;
  IF EXISTS (SELECT 1 FROM dd_type t WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.name = t.category)) THEN
    RAISE EXCEPTION 'A product type refers to a category that does not exist in this database';
  END IF;
END $$;
