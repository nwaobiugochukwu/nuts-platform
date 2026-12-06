-- A product with variants holds no stock itself; its variants do (the app has always set the product's own
-- stock to 0 when it has variants). The development data had been loaded with the variants' total on the
-- product, which also made such a product look available after every variant sold out. Correct it with a
-- ledger line (the ledger is never edited), then make the rule a database constraint.
INSERT INTO "stock_history" ("id", "adjustment", "oldStockQuantity", "newStockQuantity", "description", "productId",
                             "variantId", "createdAt", "reason", "pool", "idempotencyKey", "actorType")
SELECT gen_random_uuid()::text, -p."stock", p."stock", 0,
       'A product with variants holds no stock itself; its variants do', p."id", NULL, now(),
       'COUNT_CORRECTION', 'VENDOR', 'correct:variant-product:' || p."id", 'system'
FROM "products" p
WHERE p."hasVariants" AND p."stock" <> 0;

UPDATE "products" SET "stock" = 0 WHERE "hasVariants" AND "stock" <> 0;

ALTER TABLE "products"
  ADD CONSTRAINT "products_variant_products_hold_no_stock" CHECK (NOT "hasVariants" OR "stock" = 0);
