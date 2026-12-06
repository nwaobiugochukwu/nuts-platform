-- Two stock pools. `stock` stays what a customer can buy (so every existing read is unchanged); `houseStock` is the
-- part of it counted at NUTS House, and the vendor's part is the difference. Everything so far is vendor stock
-- (nothing has been counted in yet), so the new column starts at 0. A quantity can never be negative in either
-- pool: NUTS House stock is at least 0 and never more than the total.
ALTER TABLE "products" ADD COLUMN "houseStock" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "product_variants" ADD COLUMN "houseStock" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "products"
  ADD CONSTRAINT "products_house_stock_within_stock" CHECK ("houseStock" >= 0 AND "houseStock" <= "stock");
ALTER TABLE "product_variants"
  ADD CONSTRAINT "product_variants_house_stock_within_stock" CHECK ("houseStock" >= 0 AND "houseStock" <= "stock");
