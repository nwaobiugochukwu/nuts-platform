"use client";

import { recommendationService } from "@/api";
import type { PublicProductDealDto } from "@/api/dto/discount";
import type { ProductCardDto } from "@/api/dto/product";
import { RelatedShelfSkeletonGrid } from "@/components/domain/product/detail/RelatedShelfSkeleton";
import { RecommendationProductCard } from "@/components/domain/product/RecommendationProductCard";
import { Button } from "@/components/ui/button";
import { useBatchProductDeals } from "@/hooks/use-product-deals";
import { useRecommendationSessionId } from "@/hooks/use-recommendation-session";
import { createRecommendationRequestId } from "@/lib/recommendation-session";
import { queryKey } from "@/lib/query-key";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

/** "You may also like": products bought with, or similar to, this one. */
export function RelatedProductsShelf({
  productId,
  initialProducts,
  initialDeals,
}: {
  productId?: string;
  /** The shelf the server drew the page with, so it is there on first paint. */
  initialProducts?: ProductCardDto[];
  /** The deals for those products as a guest sees them (see `useBatchProductDeals`). */
  initialDeals?: Record<string, PublicProductDealDto>;
}) {
  const recommendationSessionId = useRecommendationSessionId();
  const [relatedRequestId, setRelatedRequestId] = useState("");

  const relatedProductsQuery = useQuery({
    queryKey: queryKey.product.related(productId ?? ""),
    queryFn: async () =>
      productId ? (await recommendationService.related(productId)).data : [],
    enabled: Boolean(productId),
    initialData: initialProducts && initialProducts.length > 0 ? initialProducts : undefined,
    staleTime: 1000 * 60 * 5,
  });
  const relatedProducts = useMemo(
    () => relatedProductsQuery.data ?? [],
    [relatedProductsQuery.data],
  );
  const relatedProductIds = useMemo(
    () => relatedProducts.map(({ id }) => id),
    [relatedProducts],
  );
  const { data: relatedDealsMap } = useBatchProductDeals(relatedProductIds, initialDeals);

  // A new request id for every product, so impressions and clicks are attributed to the right shelf view.
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setRelatedRequestId(createRecommendationRequestId());
    });
    return () => {
      cancelled = true;
    };
  }, [productId]);

  return (
    <section
      className="mt-12 border-t border-border/60 pt-10 sm:mt-16 sm:pt-12"
      aria-labelledby="related-products-heading"
      aria-busy={relatedProductsQuery.isPending}
    >
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            Keep exploring
          </p>
          <h2
            id="related-products-heading"
            className="mt-1 text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            You may also like
          </h2>
        </div>
      </div>

      {productId && relatedProductsQuery.isPending && <RelatedShelfSkeletonGrid />}

      {relatedProductsQuery.isError && (
        <div className="rounded-xl border border-border bg-card px-4 py-5 text-center">
          <p className="text-sm text-muted-foreground">
            Similar products could not be loaded.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => void relatedProductsQuery.refetch()}
          >
            Try again
          </Button>
        </div>
      )}

      {relatedProductsQuery.isSuccess && relatedProducts.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
          {relatedProducts.map((relatedProduct, position) => (
            <RecommendationProductCard
              key={relatedProduct.id}
              product={relatedProduct}
              deal={relatedDealsMap?.[relatedProduct.id]?.bestDiscount ?? null}
              surface="PRODUCT_RELATED"
              requestId={relatedRequestId}
              sessionId={recommendationSessionId}
              position={position}
              size="default"
            />
          ))}
        </div>
      )}

      {(relatedProductsQuery.isSuccess && relatedProducts.length === 0) ||
      !productId ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          No similar products are available right now.
        </p>
      ) : null}
    </section>
  );
}
