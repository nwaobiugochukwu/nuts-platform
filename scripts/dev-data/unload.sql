-- Removes exactly the rows the development dataset loaded (the ones in dev_data.loaded_rows), children before
-- parents. It matches nothing by name, prefix or date, so real rows are never touched.
--
--   bash scripts/dev-data/run.sh unload            # DRY RUN: counts what would be removed (the default)
--   DRY=0 bash scripts/dev-data/run.sh unload      # removes them
--
-- It stops, changing nothing, if a real row depends on a loaded row in a way that would block the delete
-- (for example a real order that contains a loaded product).

SELECT set_config('dd.dry', :'dry', false);

-- Without up-to-date statistics the planner can rescan the whole registry for every row it deletes.
ANALYZE dev_data.loaded_rows;

DO $$
DECLARE
  r record; n bigint; total bigint := 0; blockers bigint;
  dry boolean := current_setting('dd.dry') = '1';
BEGIN
  IF to_regclass('dev_data.loaded_rows') IS NULL THEN
    RAISE NOTICE 'Nothing is loaded (dev_data.loaded_rows does not exist).';
    RETURN;
  END IF;

  -- A real order line, or cart line, that points at a loaded product, variant or store would make the delete fail.
  SELECT (SELECT count(*) FROM order_items i
          WHERE NOT EXISTS (SELECT 1 FROM dev_data.loaded_rows l WHERE l.table_name = 'order_items' AND l.row_id = i.id)
            AND (EXISTS (SELECT 1 FROM dev_data.loaded_rows l WHERE l.table_name = 'products' AND l.row_id = i."productId")
              OR EXISTS (SELECT 1 FROM dev_data.loaded_rows l WHERE l.table_name = 'vendors' AND l.row_id = i."vendorId")))
       + (SELECT count(*) FROM orders o
          WHERE NOT EXISTS (SELECT 1 FROM dev_data.loaded_rows l WHERE l.table_name = 'orders' AND l.row_id = o.id)
            AND EXISTS (SELECT 1 FROM dev_data.loaded_rows l WHERE l.table_name = 'users' AND l.row_id = o."userId"))
  INTO blockers;
  IF blockers > 0 THEN
    RAISE EXCEPTION '% real order row(s) refer to loaded products, stores or customers, so the dataset cannot be unloaded cleanly. Nothing was changed.', blockers;
  END IF;

  IF NOT dry THEN
    -- The audit log is append-only; nothing the loader writes is in it, so it is not touched.
    NULL;
  END IF;

  FOR r IN SELECT * FROM (VALUES
    (1,  'wallet_transactions'), (2,  'vendor_wallets'),
    (3,  'discount_code_claims'), (4,  'discount_code_user_usage'), (5,  'discount_code_usages'),
    (6,  'payment_refunds'), (7,  'payments'),
    (8,  'order_status_history'), (9,  'order_items'), (10, 'orders'),
    (11, 'notifications'), (12, 'search_queries'), (13, 'shopper_activity'), (14, 'product_views'),
    (15, 'recommendation_events'), (16, 'vendor_follows'), (17, 'wishlist_items'), (18, 'reviews'),
    (19, 'cart_items'), (20, 'carts'),
    (21, 'referrals'), (22, 'referral_codes'), (23, 'discount_codes'),
    (24, 'stock_history'), (25, 'product_images'), (26, 'product_variants'), (27, 'products'),
    (28, 'shipping_addresses'), (29, 'users'), (30, 'vendors')
  ) AS t(ord, tbl) ORDER BY ord
  LOOP
    IF dry THEN
      SELECT count(*) INTO n FROM dev_data.loaded_rows WHERE table_name = r.tbl;
      RAISE NOTICE '% : % rows would be removed', rpad(r.tbl, 26), n;
    ELSE
      EXECUTE format('DELETE FROM %I WHERE id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = %L)', r.tbl, r.tbl);
      GET DIAGNOSTICS n = ROW_COUNT;
      DELETE FROM dev_data.loaded_rows WHERE table_name = r.tbl;
      RAISE NOTICE '% : % rows removed', rpad(r.tbl, 26), n;
    END IF;
    total := total + n;
  END LOOP;

  RAISE NOTICE 'TOTAL % rows %', total, CASE WHEN dry THEN '(dry run, nothing removed)' ELSE 'removed' END;
  IF NOT dry AND EXISTS (SELECT 1 FROM dev_data.loaded_rows) THEN
    RAISE EXCEPTION 'The registry still lists rows in a table the unloader does not know: %',
      (SELECT string_agg(DISTINCT table_name, ', ') FROM dev_data.loaded_rows);
  END IF;
END $$;
