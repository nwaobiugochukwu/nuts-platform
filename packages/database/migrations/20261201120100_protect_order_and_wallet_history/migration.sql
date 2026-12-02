-- Order, payment and wallet history must never be destroyed by a delete.
--   * order_items and wallet_transactions: ON DELETE RESTRICT (a vendor, product, variant,
--     user or wallet that has order lines or ledger rows cannot be removed; an empty wallet still
--     disappears with its owner because wallets keep ON DELETE CASCADE).
--   * orders.userId and payments.userId become nullable with ON DELETE SET NULL, so a removed
--     user leaves the financial record behind.
--   * orders.cartId: ON DELETE SET NULL, because deleting a cart (which a user delete cascades
--     to) used to delete the order placed from it.

ALTER TABLE "orders" DROP CONSTRAINT "orders_userId_fkey";
ALTER TABLE "orders" DROP CONSTRAINT "orders_cartId_fkey";
ALTER TABLE "payments" DROP CONSTRAINT "payments_userId_fkey";
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_vendorId_fkey";
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_productId_fkey";
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_variantId_fkey";
ALTER TABLE "wallet_transactions" DROP CONSTRAINT "wallet_transactions_vendor_wallet_id_fkey";
ALTER TABLE "wallet_transactions" DROP CONSTRAINT "wallet_transactions_user_wallet_id_fkey";

ALTER TABLE "orders" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "payments" ALTER COLUMN "userId" DROP NOT NULL;

ALTER TABLE "orders" ADD CONSTRAINT "orders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "carts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_vendor_wallet_id_fkey" FOREIGN KEY ("vendor_wallet_id") REFERENCES "vendor_wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_user_wallet_id_fkey" FOREIGN KEY ("user_wallet_id") REFERENCES "user_wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
