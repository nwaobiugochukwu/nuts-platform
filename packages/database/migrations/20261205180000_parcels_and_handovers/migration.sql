-- Parcels and hub handovers: one parcel per order, one handover per vendor on it.
CREATE TYPE "ParcelStatus" AS ENUM ('AWAITING_ITEMS', 'READY_TO_PACK', 'PACKED', 'DISPATCH_REQUESTED', 'RIDER_ASSIGNED', 'OUT_FOR_DELIVERY', 'ARRIVING', 'DELIVERED', 'DELIVERY_FAILED', 'RETURNED_TO_HUB', 'CANCELLED');
CREATE TYPE "HandoverStatus" AS ENUM ('AWAITING_HANDOVER', 'HANDED_OVER', 'ACCEPTED', 'REJECTED', 'LATE', 'CANCELLED');

CREATE TABLE "parcels" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "status" "ParcelStatus" NOT NULL DEFAULT 'AWAITING_ITEMS',
    "tracking_token" TEXT NOT NULL,
    "packed_at" TIMESTAMP(3),
    "dispatched_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "parcels_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "parcel_handovers" (
    "id" TEXT NOT NULL,
    "parcel_id" TEXT NOT NULL,
    "vendor_id" TEXT NOT NULL,
    "status" "HandoverStatus" NOT NULL DEFAULT 'AWAITING_HANDOVER',
    "due_at" TIMESTAMP(3) NOT NULL,
    "handed_over_at" TIMESTAMP(3),
    "checked_in_at" TIMESTAMP(3),
    "check_in_note" TEXT,
    "late_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "parcel_handovers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "parcels_order_id_key" ON "parcels"("order_id");
CREATE UNIQUE INDEX "parcels_tracking_token_key" ON "parcels"("tracking_token");
CREATE INDEX "parcels_status_created_at_idx" ON "parcels"("status", "created_at");
CREATE UNIQUE INDEX "parcel_handovers_parcel_id_vendor_id_key" ON "parcel_handovers"("parcel_id", "vendor_id");
CREATE INDEX "parcel_handovers_vendor_id_status_due_at_idx" ON "parcel_handovers"("vendor_id", "status", "due_at");
CREATE INDEX "parcel_handovers_status_due_at_idx" ON "parcel_handovers"("status", "due_at");

ALTER TABLE "parcels" ADD CONSTRAINT "parcels_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "parcel_handovers" ADD CONSTRAINT "parcel_handovers_parcel_id_fkey" FOREIGN KEY ("parcel_id") REFERENCES "parcels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "parcel_handovers" ADD CONSTRAINT "parcel_handovers_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: every order that was paid (PROCESSING and later, not cancelled or expired unpaid) gets a parcel and a
-- handover per vendor, copying where it already is, so nothing in flight breaks.
INSERT INTO "parcels" ("id", "order_id", "status", "tracking_token", "delivered_at", "created_at", "updated_at")
SELECT gen_random_uuid()::text, o."id",
       CASE o."status"
         WHEN 'DELIVERED' THEN 'DELIVERED'
         WHEN 'SHIPPED' THEN 'OUT_FOR_DELIVERY'
         ELSE 'AWAITING_ITEMS' END::"ParcelStatus",
       replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
       CASE WHEN o."status" = 'DELIVERED' THEN o."updatedAt" END,
       o."createdAt", CURRENT_TIMESTAMP
FROM "orders" o
WHERE o."status" IN ('PROCESSING', 'SHIPPED', 'DELIVERED');

INSERT INTO "parcel_handovers" ("id", "parcel_id", "vendor_id", "status", "due_at", "handed_over_at", "checked_in_at", "created_at", "updated_at")
SELECT gen_random_uuid()::text, p."id", oi."vendorId",
       CASE WHEN p."status" IN ('DELIVERED', 'OUT_FOR_DELIVERY') THEN 'ACCEPTED' ELSE 'AWAITING_HANDOVER' END::"HandoverStatus",
       p."created_at" + INTERVAL '24 hours',
       CASE WHEN p."status" IN ('DELIVERED', 'OUT_FOR_DELIVERY') THEN p."created_at" END,
       CASE WHEN p."status" IN ('DELIVERED', 'OUT_FOR_DELIVERY') THEN p."created_at" END,
       p."created_at", CURRENT_TIMESTAMP
FROM "parcels" p
JOIN (SELECT DISTINCT "orderId", "vendorId" FROM "order_items") oi ON oi."orderId" = p."order_id";
