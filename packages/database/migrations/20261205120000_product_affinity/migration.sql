-- How strongly two products are bought together, rebuilt on a schedule (never written by a request).
CREATE TABLE "product_affinity" (
    "product_id" TEXT NOT NULL,
    "other_product_id" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "pair_count" INTEGER NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_affinity_pkey" PRIMARY KEY ("product_id","other_product_id")
);

CREATE INDEX "product_affinity_product_id_score_idx" ON "product_affinity"("product_id", "score" DESC);

ALTER TABLE "product_affinity" ADD CONSTRAINT "product_affinity_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "product_affinity" ADD CONSTRAINT "product_affinity_other_product_id_fkey" FOREIGN KEY ("other_product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
