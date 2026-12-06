-- Naming: "parcel" becomes "delivery" and "handover" becomes "store drop-off" (customers and staff never see
-- the old words). Rename in place so no row is touched.
ALTER TYPE "ParcelStatus" RENAME TO "DeliveryStatus";
ALTER TYPE "HandoverStatus" RENAME TO "StoreDropOffStatus";
ALTER TYPE "StoreDropOffStatus" RENAME VALUE 'AWAITING_HANDOVER' TO 'AWAITING_DROP_OFF';
ALTER TYPE "StoreDropOffStatus" RENAME VALUE 'HANDED_OVER' TO 'DROPPED_OFF';

ALTER TABLE "parcels" RENAME TO "deliveries";
ALTER TABLE "parcel_handovers" RENAME TO "store_drop_offs";
ALTER TABLE "store_drop_offs" RENAME COLUMN "parcel_id" TO "delivery_id";
ALTER TABLE "store_drop_offs" RENAME COLUMN "handed_over_at" TO "dropped_off_at";

ALTER TABLE "deliveries" RENAME CONSTRAINT "parcels_pkey" TO "deliveries_pkey";
ALTER TABLE "store_drop_offs" RENAME CONSTRAINT "parcel_handovers_pkey" TO "store_drop_offs_pkey";
ALTER TABLE "deliveries" RENAME CONSTRAINT "parcels_order_id_fkey" TO "deliveries_order_id_fkey";
ALTER TABLE "store_drop_offs" RENAME CONSTRAINT "parcel_handovers_parcel_id_fkey" TO "store_drop_offs_delivery_id_fkey";
ALTER TABLE "store_drop_offs" RENAME CONSTRAINT "parcel_handovers_vendor_id_fkey" TO "store_drop_offs_vendor_id_fkey";

ALTER INDEX "parcels_order_id_key" RENAME TO "deliveries_order_id_key";
ALTER INDEX "parcels_tracking_token_key" RENAME TO "deliveries_tracking_token_key";
ALTER INDEX "parcels_status_created_at_idx" RENAME TO "deliveries_status_created_at_idx";
ALTER INDEX "parcel_handovers_parcel_id_vendor_id_key" RENAME TO "store_drop_offs_delivery_id_vendor_id_key";
ALTER INDEX "parcel_handovers_vendor_id_status_due_at_idx" RENAME TO "store_drop_offs_vendor_id_status_due_at_idx";
ALTER INDEX "parcel_handovers_status_due_at_idx" RENAME TO "store_drop_offs_status_due_at_idx";
