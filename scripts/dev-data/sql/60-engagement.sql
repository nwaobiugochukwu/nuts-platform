-- Development dataset: how people use the shop. Reviews (only from delivered orders), wishlists, open carts,
-- notifications about orders, follows, and the browsing and search trail that recommendations are built from.
-- Everything is dated after the customer and the product it concerns existed, and none of it is in the future.

-- ── Reviews: about 30% of delivered purchases are reviewed. Most are positive, as in a real shop. ────
CREATE TEMP TABLE dd_rv ON COMMIT DROP AS
SELECT row_number() OVER (ORDER BY r.user_n, r.product_n)::int AS n, r.user_n, r.product_n, r.delivered_at, r.city,
       CASE WHEN r.u < 0.03 THEN 1 WHEN r.u < 0.07 THEN 2 WHEN r.u < 0.16 THEN 3 WHEN r.u < 0.43 THEN 4 ELSE 5 END AS rating
FROM (
  SELECT DISTINCT ON (o.user_n, i.product_n) o.user_n, i.product_n, o.created_at + o.elapsed * 0.8 AS delivered_at,
         pg_temp.hf('rr' || o.user_n || '-' || i.product_n) AS u, a.city
  FROM dd_oi i
  JOIN dd_ot o ON o.n = i.order_n
  JOIN dd_addr a ON a.user_n = o.user_n AND a.k = 1
  WHERE o.status = 'DELIVERED' AND pg_temp.hf('rs' || o.user_n || '-' || i.product_n) < 0.30
  ORDER BY o.user_n, i.product_n, o.created_at
) r;

CREATE TEMP TABLE dd_review ON COMMIT DROP AS
SELECT v.*,
       CASE WHEN pg_temp.hf('rn' || v.n) < 0.22 THEN NULL
            ELSE (CASE v.rating
                    WHEN 5 THEN pg_temp.pick(ARRAY['Excellent quality, exactly as described.','Arrived well packaged and earlier than expected. Very happy with it.','Great value for the price. I will order again.','The seller was responsive and the item is even better than the photos.','Perfect! Exactly what I was looking for.','Beautiful workmanship. Highly recommended.'], 'rt' || v.n)
                    WHEN 4 THEN pg_temp.pick(ARRAY['Good quality and a fair price. Delivery took a little longer than expected.','Nice product and it matches the description. The packaging could be better.','Happy with my purchase. I would buy from this store again.','Solid quality for the price.'], 'rt' || v.n)
                    WHEN 3 THEN pg_temp.pick(ARRAY['It is okay, but not quite what the photos suggested.','Decent for the price. Delivery was slow.','Average quality. It does the job.'], 'rt' || v.n)
                    WHEN 2 THEN pg_temp.pick(ARRAY['The quality is below what I expected for the price.','It arrived late and the packaging was damaged.'], 'rt' || v.n)
                    ELSE pg_temp.pick(ARRAY['Not as described and the seller was slow to respond.','Very disappointed. It stopped working after a few days.'], 'rt' || v.n) END)
                 || CASE WHEN pg_temp.hf('rd' || v.n) < 0.4
                         THEN ' Delivery to ' || v.city || ' took ' || (1 + floor(pg_temp.hf('rk' || v.n) * 5)::int) || ' days.' ELSE '' END
       END AS comment,
       LEAST(v.delivered_at + (1 + pg_temp.hf('rc' || v.n) * 8) * interval '1 day', localtimestamp - interval '2 hours') AS at,
       pg_temp.hf('ra' || v.n) >= 0.02 AS active
FROM dd_rv v;

WITH ins AS (
  INSERT INTO reviews (id, rating, comment, "isActive", "createdAt", "updatedAt", "userId", "productId")
  SELECT pg_temp.uid('review:' || r.n), r.rating, r.comment, r.active, r.at, r.at,
         pg_temp.uid('user:' || r.user_n), pg_temp.uid('product:' || r.product_n)
  FROM dd_review r
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'reviews', id FROM ins;

-- Each product keeps a summary of its active reviews (the app maintains this from review events).
UPDATE products p SET rating_count = a.c, rating_average = a.avg, rating_breakdown = a.br
FROM (
  SELECT r.product_n, count(*)::int AS c, round(avg(r.rating)::numeric, 2)::float AS avg,
         jsonb_build_object('1', count(*) FILTER (WHERE r.rating = 1), '2', count(*) FILTER (WHERE r.rating = 2),
                            '3', count(*) FILTER (WHERE r.rating = 3), '4', count(*) FILTER (WHERE r.rating = 4),
                            '5', count(*) FILTER (WHERE r.rating = 5)) AS br
  FROM dd_review r WHERE r.active GROUP BY r.product_n
) a
WHERE p.id = pg_temp.uid('product:' || a.product_n);

ANALYZE dd_review;

-- ── Wishlists: about 6,000 saved items ─────────────────────────────────────────────────────────────
WITH ins AS (
  INSERT INTO wishlist_items (id, "createdAt", "userId", "productId", "lastObservedPrice", "lastObservedStock", "lastObservedAt")
  SELECT pg_temp.uid('wish:' || w.u || ':' || w.p), pg_temp.ago(LEAST(pg_temp.hf('wd' || w.g) * 200, du.age_days - 1, dp.age_days - 1)),
         pg_temp.uid('user:' || w.u), pg_temp.uid('product:' || w.p), pr.price, pr.stock, pg_temp.ago(pg_temp.hf('wo' || w.g) * 14)
  FROM (
    SELECT DISTINCT ON (x.u, x.p) x.g, x.u, x.p
    FROM (
      SELECT g, 1 + floor(3200 * pg_temp.hf('wu' || g))::int AS u,
             (SELECT e.product_n FROM dd_elig e WHERE e.rn = 1 + floor((SELECT n FROM dd_elig_n) * power(pg_temp.hf('wp' || g), 1.8))::int) AS p
      FROM generate_series(1, 6500) g
    ) x ORDER BY x.u, x.p, x.g
  ) w
  JOIN dd_user du ON du.n = w.u
  JOIN dd_prod dp ON dp.n = w.p
  JOIN products pr ON pr.id = pg_temp.uid('product:' || w.p)
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'wishlist_items', id FROM ins;

-- ── Open carts: about 640 customers have items in their cart, all recent (older carts are cleared). ──
CREATE TEMP TABLE dd_cart ON COMMIT DROP AS
SELECT row_number() OVER (ORDER BY u.n)::int AS n, u.n AS user_n, 0.05 + pg_temp.hf('cc' || u.n) * 24 AS age_days,
       1 + floor(pg_temp.hf('ci' || u.n) * 4)::int AS n_items
FROM dd_user u WHERE u.n % 5 = 2 AND u.n > 25 AND u.age_days > 26
LIMIT 640;

WITH ins AS (
  INSERT INTO carts (id, "userId", "checkedOut", "abandonedCartAlerted", "createdAt", "updatedAt")
  SELECT pg_temp.uid('cart:' || c.n), pg_temp.uid('user:' || c.user_n), false,
         c.age_days > 2 AND pg_temp.hf('cr' || c.n) < 0.5, pg_temp.ago(c.age_days), pg_temp.ago(c.age_days * 0.6)
  FROM dd_cart c
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'carts', id FROM ins;

WITH ins AS (
  INSERT INTO cart_items (id, quantity, "unitPrice", "totalPrice", "createdAt", "updatedAt", "cartId", "productId", "variantId")
  SELECT pg_temp.uid('cartitem:' || x.cart_n || ':' || x.product_n), x.qty, p.price, x.qty * p.price,
         pg_temp.ago(c.age_days), pg_temp.ago(c.age_days * 0.6), pg_temp.uid('cart:' || x.cart_n), pg_temp.uid('product:' || x.product_n),
         CASE WHEN p.has_var THEN pg_temp.uid('variant:' || x.product_n || ':' || (1 + floor(pg_temp.hf('cv' || x.cart_n || '-' || x.product_n) * vc.c)::int)) END
  FROM (
    SELECT DISTINCT ON (c.n, e.product_n) c.n AS cart_n, e.product_n, 1 + (CASE WHEN pg_temp.hf('cq' || c.n || '-' || i) < 0.8 THEN 0 ELSE 1 END) AS qty
    FROM dd_cart c
    CROSS JOIN generate_series(1, 4) i
    JOIN dd_elig e ON e.rn = 1 + floor((SELECT n FROM dd_elig_n) * power(pg_temp.hf('cp' || c.n || '-' || i), 1.8))::int
    WHERE i <= c.n_items
    ORDER BY c.n, e.product_n, i
  ) x
  JOIN dd_cart c ON c.n = x.cart_n
  JOIN dd_prod p ON p.n = x.product_n
  LEFT JOIN dd_varcount vc ON vc.product_n = p.n
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'cart_items', id FROM ins;

-- ── Notifications about orders placed in the last 90 days (older ones would already have been cleared) ──
WITH ins AS (
  INSERT INTO notifications (id, "userId", role, type, title, message, priority, link, "isRead", "readAt", "createdAt", "updatedAt", "dedupeKey")
  SELECT pg_temp.uid('notification:' || n.kind || ':' || n.order_n), pg_temp.uid('user:' || n.user_n), 'USER'::"ROLE",
         n.type::"NotificationType", n.title, n.message, 'MEDIUM'::"NotificationPriority",
         '/order/' || pg_temp.uid('order:' || n.order_n) || '#tracking',
         n.is_read, CASE WHEN n.is_read THEN LEAST(n.at + pg_temp.hf('nr' || n.order_n || n.kind) * interval '2 days', localtimestamp) END,
         n.at, n.at,
         n.type || ':' || pg_temp.uid('order:' || n.order_n) || ':USER:' || pg_temp.uid('user:' || n.user_n)
  FROM (
    SELECT s.*, (s.at < pg_temp.ago(3) AND pg_temp.hf('nx' || s.order_n || s.kind) < 0.85) AS is_read
    FROM (
      SELECT o.n AS order_n, o.user_n, 'paid' AS kind, 'PAYMENT_RECEIVED' AS type, 'Payment received' AS title,
             'We received your payment of ₦' || to_char(o.total - COALESCE(d.amount, 0), 'FM999,999,999') || ' for order #'
               || 'ORD-' || to_char(o.created_at, 'YYYYMMDD') || '-' || upper(substr(md5('ordno' || o.n), 1, 8)) || '.' AS message,
             o.created_at + interval '5 minutes' AS at
      FROM dd_ot o LEFT JOIN dd_odisc d ON d.order_n = o.n WHERE o.status <> 'CANCELLED' AND o.age_days <= 90
      UNION ALL
      SELECT o.n, o.user_n, 'shipped', 'ORDER_SHIPPED', 'Your order is on its way',
             'Order #ORD-' || to_char(o.created_at, 'YYYYMMDD') || '-' || upper(substr(md5('ordno' || o.n), 1, 8)) || ' has been handed to a dispatch rider.',
             o.created_at + o.elapsed * 0.5
      FROM dd_ot o WHERE o.status IN ('SHIPPED', 'DELIVERED', 'REFUNDED') AND o.age_days <= 90
      UNION ALL
      SELECT o.n, o.user_n, 'delivered', 'ORDER_DELIVERED', 'Order delivered',
             'Your order #ORD-' || to_char(o.created_at, 'YYYYMMDD') || '-' || upper(substr(md5('ordno' || o.n), 1, 8)) || ' has been delivered.',
             o.created_at + o.elapsed * 0.8
      FROM dd_ot o WHERE o.status IN ('DELIVERED', 'REFUNDED') AND o.age_days <= 90
    ) s
  ) n
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'notifications', id FROM ins;

-- ── Follows: about 5,000. Busy stores have more followers. ─────────────────────────────────────────
WITH ins AS (
  INSERT INTO vendor_follows (id, user_id, vendor_id, created_at)
  SELECT pg_temp.uid('follow:' || f.u || ':' || f.v), pg_temp.uid('user:' || f.u), pg_temp.uid('vendor:' || f.v),
         pg_temp.ago(LEAST(pg_temp.hf('fd' || f.g) * 250, du.age_days - 1, dv.age_days - 1))
  FROM (
    SELECT DISTINCT ON (u, v) g, u, v
    FROM (SELECT g, 1 + floor(3200 * pg_temp.hf('fu' || g))::int AS u,
                 1 + floor(57 * power(pg_temp.hf('fv' || g), 1.5))::int AS v
          FROM generate_series(1, 5500) g) x
    ORDER BY u, v, g
  ) f
  JOIN dd_user du ON du.n = f.u
  JOIN dd_vendor dv ON dv.n = f.v
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'vendor_follows', id FROM ins;

-- ── Browsing and search trail: what recommendations and the analytics pages are built from ──────────
WITH ins AS (
  INSERT INTO product_views (id, "productId", "userId", "sessionId", "createdAt", visitor_id)
  SELECT pg_temp.uid('view:' || v.g), pg_temp.uid('product:' || v.p),
         CASE WHEN v.g % 20 < 11 THEN pg_temp.uid('user:' || v.u) END,
         pg_temp.uid('session:' || (v.g % 9000)),
         pg_temp.ago(LEAST(power(pg_temp.hf('vd' || v.g), 1.3) * 170, dp.age_days - 1)),
         CASE WHEN v.g % 20 >= 11 THEN pg_temp.uid('visitor:' || (v.g % 4000)) END
  FROM (
    SELECT g, 1 + floor(3200 * pg_temp.hf('vu' || g))::int AS u,
           (SELECT e.product_n FROM dd_elig e WHERE e.rn = 1 + floor((SELECT n FROM dd_elig_n) * power(pg_temp.hf('vp' || g), 1.6))::int) AS p
    FROM generate_series(1, 30000) g
  ) v JOIN dd_prod dp ON dp.n = v.p
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'product_views', id FROM ins;

WITH ins AS (
  INSERT INTO shopper_activity (id, event_type, vendor_id, product_id, user_id, visitor_id, created_at)
  SELECT pg_temp.uid('activity:' || a.g),
         CASE WHEN pg_temp.hf('at' || a.g) < 0.40 THEN 'STORE_VIEW' WHEN pg_temp.hf('at' || a.g) < 0.65 THEN 'CART_ADD'
              WHEN pg_temp.hf('at' || a.g) < 0.80 THEN 'WISHLIST_ADD' WHEN pg_temp.hf('at' || a.g) < 0.92 THEN 'CART_REMOVE'
              ELSE 'WISHLIST_REMOVE' END,
         pg_temp.uid('vendor:' || dp.vendor_n), pg_temp.uid('product:' || a.p),
         CASE WHEN a.g % 20 < 11 THEN pg_temp.uid('user:' || a.u) END,
         CASE WHEN a.g % 20 >= 11 THEN pg_temp.uid('visitor:' || (a.g % 4000)) END,
         pg_temp.ago(LEAST(pg_temp.hf('ad' || a.g) * 150, dp.age_days - 1))
  FROM (
    SELECT g, 1 + floor(3200 * pg_temp.hf('au' || g))::int AS u,
           (SELECT e.product_n FROM dd_elig e WHERE e.rn = 1 + floor((SELECT n FROM dd_elig_n) * power(pg_temp.hf('ap' || g), 1.6))::int) AS p
    FROM generate_series(1, 12000) g
  ) a JOIN dd_prod dp ON dp.n = a.p
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'shopper_activity', id FROM ins;

WITH ins AS (
  INSERT INTO recommendation_events (id, event_type, surface, product_id, vendor_id, user_id, created_at)
  SELECT pg_temp.uid('recevent:' || e.g),
         CASE WHEN pg_temp.hf('et' || e.g) < 0.50 THEN 'IMPRESSION' WHEN pg_temp.hf('et' || e.g) < 0.75 THEN 'CLICK'
              WHEN pg_temp.hf('et' || e.g) < 0.85 THEN 'CART_ADD' WHEN pg_temp.hf('et' || e.g) < 0.90 THEN 'PURCHASE'
              ELSE 'PRODUCT_VIEW' END,
         pg_temp.pick(ARRAY['home','home','product_detail','search','category'], 'es' || e.g),
         pg_temp.uid('product:' || e.p), pg_temp.uid('vendor:' || dp.vendor_n), pg_temp.uid('user:' || e.u),
         pg_temp.ago(LEAST(pg_temp.hf('ed' || e.g) * 150, dp.age_days - 1))
  FROM (
    SELECT g, 1 + floor(3200 * pg_temp.hf('eu' || g))::int AS u,
           (SELECT x.product_n FROM dd_elig x WHERE x.rn = 1 + floor((SELECT n FROM dd_elig_n) * power(pg_temp.hf('ep' || g), 1.6))::int) AS p
    FROM generate_series(1, 10000) g
  ) e JOIN dd_prod dp ON dp.n = e.p
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'recommendation_events', id FROM ins;

WITH ins AS (
  INSERT INTO search_queries (id, query, "resultsCount", "userId", "sessionId", "createdAt")
  SELECT pg_temp.uid('search:' || s.g), s.q, s.results,
         CASE WHEN s.g % 10 < 6 THEN pg_temp.uid('user:' || s.u) END, pg_temp.uid('session:' || (s.g % 3000)),
         pg_temp.ago(pg_temp.hf('sd' || s.g) * 160)
  FROM (
    SELECT g, 1 + floor(3200 * pg_temp.hf('su' || g))::int AS u,
           (ARRAY['ankara dress','ankara bag','sandals','leather slippers','phone case','shea butter','black soap','wireless earbuds',
                  'power bank','solar lantern','backpack','scarf','smart watch','agbada','aso oke','adire','wooden chair','brass sculpture',
                  'clay pot','jollof spice','suya spice','honey','zobo','tiger nut','hibiscus tea','coconut oil','perfume oil','incense',
                  'bluetooth speaker','phone stand','laptop bag','denim jacket','sneakers','head wrap','beaded necklace','cowries bracelet',
                  'wall mirror','throw pillow','table lamp','gift hamper'])[1 + floor(pg_temp.hf('sq' || g) * 40)::int] AS q,
           3 + floor(power(pg_temp.hf('sr' || g), 1.4) * 117)::int AS results
    FROM generate_series(1, 4000) g
  ) s
  RETURNING id
)
INSERT INTO dev_data.loaded_rows SELECT 'search_queries', id FROM ins;

-- Give the planner real numbers for the registry, so unload can match rows with a hash join.
ANALYZE dev_data.loaded_rows;
