-- The stock ledger. `stock_history` already records most changes to a quantity; this makes it complete,
-- explained and tamper-proof: a fixed list of reasons, the pool the stock is in, the order that caused a
-- change, an idempotency key, an opening balance for every quantity whose history did not add up, a
-- database rule against negative stock, and append-only protection.

CREATE TYPE "StockMovementReason" AS ENUM (
  'OPENING_BALANCE', 'LEGACY', 'PRODUCT_CREATED', 'VENDOR_SET', 'ADMIN_ADJUSTMENT', 'ORDER_PLACED',
  'ORDER_CANCELLED', 'ORDER_EXPIRED', 'ORDER_REFUNDED', 'STOCK_IN', 'COUNT_CORRECTION', 'DAMAGE', 'LOSS',
  'FOUND', 'RETURN_RESTOCK'
);
CREATE TYPE "StockPool" AS ENUM ('VENDOR', 'HUB');

ALTER TABLE "stock_history"
  ADD COLUMN "reason" "StockMovementReason" NOT NULL DEFAULT 'LEGACY',
  ADD COLUMN "pool" "StockPool" NOT NULL DEFAULT 'VENDOR',
  ADD COLUMN "orderId" TEXT,
  ADD COLUMN "idempotencyKey" TEXT,
  ADD COLUMN "actorType" TEXT;

CREATE UNIQUE INDEX "stock_history_idempotencyKey_key" ON "stock_history"("idempotencyKey");
CREATE INDEX "stock_history_orderId_idx" ON "stock_history"("orderId");

-- Opening balance: one line for each product and variant whose recorded history does not add up to its stock,
-- so from here on stock = the sum of its ledger lines. Everything starts in the vendor pool: nothing has been
-- counted at the hub yet.
INSERT INTO "stock_history" ("id", "adjustment", "oldStockQuantity", "newStockQuantity", "description", "productId",
                             "variantId", "createdAt", "reason", "pool", "idempotencyKey", "actorType")
SELECT gen_random_uuid()::text, p."stock" - COALESCE(s.total, 0), COALESCE(s.total, 0), p."stock",
       'Opening balance when the stock ledger started', p."id", NULL, now(), 'OPENING_BALANCE', 'VENDOR',
       'opening:product:' || p."id", 'system'
FROM "products" p
LEFT JOIN (SELECT "productId", sum("adjustment") AS total FROM "stock_history" WHERE "variantId" IS NULL GROUP BY 1) s
       ON s."productId" = p."id"
WHERE p."stock" <> COALESCE(s.total, 0);

INSERT INTO "stock_history" ("id", "adjustment", "oldStockQuantity", "newStockQuantity", "description", "productId",
                             "variantId", "createdAt", "reason", "pool", "idempotencyKey", "actorType")
SELECT gen_random_uuid()::text, v."stock" - COALESCE(s.total, 0), COALESCE(s.total, 0), v."stock",
       'Opening balance when the stock ledger started', v."productId", v."id", now(), 'OPENING_BALANCE', 'VENDOR',
       'opening:variant:' || v."id", 'system'
FROM "product_variants" v
LEFT JOIN (SELECT "variantId", sum("adjustment") AS total FROM "stock_history" WHERE "variantId" IS NOT NULL GROUP BY 1) s
       ON s."variantId" = v."id"
WHERE v."stock" <> COALESCE(s.total, 0);

-- Stock can never be negative, whatever the code does.
ALTER TABLE "products" ADD CONSTRAINT "products_stock_non_negative" CHECK ("stock" >= 0);
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_stock_non_negative" CHECK ("stock" >= 0);

-- Append-only. A line is never edited or removed by a statement. Removing a product removes its lines through
-- the foreign key (a cascade runs one trigger level deeper than a direct statement, so it is allowed).
CREATE OR REPLACE FUNCTION stock_history_reject_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'stock_history is append-only (% is not allowed); record a correcting line instead', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER stock_history_no_update_delete
  BEFORE UPDATE OR DELETE ON "stock_history"
  FOR EACH ROW EXECUTE FUNCTION stock_history_reject_change();

CREATE TRIGGER stock_history_no_truncate
  BEFORE TRUNCATE ON "stock_history"
  FOR EACH STATEMENT EXECUTE FUNCTION stock_history_reject_change();
