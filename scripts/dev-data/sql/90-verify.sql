-- Development dataset: the loader checks its own work. This runs in the same transaction as the load, so if any
-- rule is broken everything rolls back and nothing is left behind.

DO $$
DECLARE bad bigint;
BEGIN
  -- 1. Every id is a valid version-4 UUID, so a UUID check in the API accepts it.
  SELECT count(*) INTO bad FROM dev_data.loaded_rows
   WHERE row_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  IF bad > 0 THEN RAISE EXCEPTION '% loaded id(s) are not valid UUIDs', bad; END IF;

  -- 2. The word "seed" appears in nothing a person can see.
  SELECT (SELECT count(*) FROM products p WHERE p.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'products')
            AND (p.name ILIKE '%seed%' OR p.description ILIKE '%seed%' OR p.sku ILIKE '%seed%' OR p.slug ILIKE '%seed%'))
       + (SELECT count(*) FROM vendors v WHERE v.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'vendors')
            AND (v."storeName" ILIKE '%seed%' OR v.email ILIKE '%seed%' OR v."storeDescription" ILIKE '%seed%' OR v."storeSlug" ILIKE '%seed%'))
       + (SELECT count(*) FROM users u WHERE u.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'users')
            AND (u.email ILIKE '%seed%' OR u."firstName" ILIKE '%seed%' OR u."lastName" ILIKE '%seed%'))
       + (SELECT count(*) FROM orders o WHERE o.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'orders')
            AND (o."orderNumber" ILIKE '%seed%' OR o."shippingAddress" ILIKE '%seed%' OR o."discountCode" ILIKE '%seed%'))
       + (SELECT count(*) FROM discount_codes d WHERE d.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'discount_codes')
            AND (d.code ILIKE '%seed%' OR d.description ILIKE '%seed%'))
       + (SELECT count(*) FROM reviews r WHERE r.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'reviews')
            AND r.comment ILIKE '%seed%')
       + (SELECT count(*) FROM notifications n WHERE n.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'notifications')
            AND (n.title ILIKE '%seed%' OR n.message ILIKE '%seed%'))
       + (SELECT count(*) FROM shipping_addresses a WHERE a.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'shipping_addresses')
            AND (a.full_name ILIKE '%seed%' OR a.street ILIKE '%seed%'))
  INTO bad;
  IF bad > 0 THEN RAISE EXCEPTION '% loaded value(s) still contain the word "seed"', bad; END IF;

  -- 3. Every address mail could be sent to is on a domain that can not receive mail.
  SELECT (SELECT count(*) FROM users u WHERE u.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'users')
            AND u.email !~* '(\.(test|example|invalid|localhost)|(^|[@.])example\.(com|net|org))$')
       + (SELECT count(*) FROM vendors v WHERE v.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'vendors')
            AND (v.email !~* '(\.(test|example|invalid|localhost)|(^|[@.])example\.(com|net|org))$'
              OR v."businessEmail" !~* '(\.(test|example|invalid|localhost)|(^|[@.])example\.(com|net|org))$'))
  INTO bad;
  IF bad > 0 THEN RAISE EXCEPTION '% loaded email address(es) could receive real mail', bad; END IF;

  -- 4. Money adds up: order totals, payments, and every wallet against its ledger.
  SELECT count(*) INTO bad FROM orders o
   WHERE o.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'orders')
     AND (o."totalAmount" <> (SELECT sum("totalPrice") FROM order_items WHERE "orderId" = o.id)
       OR o."finalAmount" <> o."totalAmount" - o."discountAmount"
       OR o."finalAmount" <> (SELECT amount FROM payments WHERE "orderId" = o.id));
  IF bad > 0 THEN RAISE EXCEPTION '% order(s) whose totals do not add up', bad; END IF;

  SELECT count(*) INTO bad FROM vendor_wallets w
   WHERE w.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'vendor_wallets')
     AND (w.balance < 0 OR w."pendingBalance" < 0 OR w."lifetimeEarnings" < 0
       OR w.balance <> COALESCE((SELECT sum(CASE WHEN reason = 'COMMISSION' THEN amount WHEN reason = 'WITHDRAWAL' THEN -amount ELSE 0 END)
                                 FROM wallet_transactions t WHERE t.vendor_wallet_id = w.id), 0)
       OR w."pendingBalance" <> COALESCE((SELECT sum(CASE WHEN reason = 'SALE' THEN amount WHEN reason IN ('COMMISSION', 'REFUND') THEN -amount ELSE 0 END)
                                          FROM wallet_transactions t WHERE t.vendor_wallet_id = w.id), 0)
       OR w."lifetimeEarnings" <> COALESCE((SELECT sum(CASE WHEN reason = 'SALE' THEN amount WHEN reason = 'REFUND' THEN -amount ELSE 0 END)
                                            FROM wallet_transactions t WHERE t.vendor_wallet_id = w.id), 0));
  IF bad > 0 THEN RAISE EXCEPTION '% wallet(s) that do not match their ledger', bad; END IF;

  -- 5. Nothing is in the future, and nothing is left pending that the system would be working on.
  SELECT (SELECT count(*) FROM orders WHERE id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'orders')
            AND ("createdAt" > localtimestamp OR "updatedAt" > localtimestamp OR status IN ('PENDING', 'REFUND_PENDING')))
       + (SELECT count(*) FROM reviews WHERE id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'reviews') AND "createdAt" > localtimestamp)
  INTO bad;
  IF bad > 0 THEN RAISE EXCEPTION '% row(s) dated in the future or left pending', bad; END IF;

  -- 6. The data is the size it should be.
  IF (SELECT count(*) FROM dev_data.loaded_rows WHERE table_name = 'products') < 1500
     OR (SELECT count(*) FROM dev_data.loaded_rows WHERE table_name = 'orders') < 8000 THEN
    RAISE EXCEPTION 'The dataset is smaller than expected; something did not load';
  END IF;
END $$;
