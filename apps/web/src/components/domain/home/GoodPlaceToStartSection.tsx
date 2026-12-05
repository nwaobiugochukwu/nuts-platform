"use client";

import { TrendingSkeleton } from "@/components/feedback/TrendingSkeleton";
import type { GoodPlaceToStartSource } from "@/api/dto/recommendations";
import type { ProductCardDto } from "@/api/dto/product";
import { RecommendationProductCard } from "@/components/domain/product/RecommendationProductCard";
import { useBatchProductDeals } from "@/hooks/use-product-deals";
import Link from "@/components/navigation/AppLink";
import { createRecommendationRequestId } from "@/lib/recommendation-session";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

/** The one line that says why a product is on the shelf. */
const SOURCE_REASON: Record<GoodPlaceToStartSource, string> = {
  store_sampler: "From a store worth discovering",
  for_you: "Picked from what you've looked at",
};

function reasonFor(sources: Record<string, GoodPlaceToStartSource> | undefined, productId: string): string | null {
  const source = sources?.[productId];
  return source ? SOURCE_REASON[source] : null;
}

interface GoodPlaceToStartSectionProps {
  products: ProductCardDto[];
  /** Why each product is here, by product id; products without an entry show no reason. */
  sources?: Record<string, GoodPlaceToStartSource>;
  sessionId: string;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}

export function GoodPlaceToStartSection({
  products,
  sources,
  sessionId,
  isLoading,
  isError,
  onRetry,
}: GoodPlaceToStartSectionProps) {
  const productsRef = useRef<HTMLDivElement>(null);
  const [requestId, setRequestId] = useState("");

  const diverseProducts = useMemo(() => {
    const seenVendors = new Set<string>();
    const seenProducts = new Set<string>();
    return products.filter((product) => {
      const vendorId = product.vendor?.id;
      if (!vendorId || seenVendors.has(vendorId) || seenProducts.has(product.id)) return false;
      seenVendors.add(vendorId);
      seenProducts.add(product.id);
      return true;
    }).slice(0, 12);
  }, [products]);
  const productSignature = diverseProducts.map(({ id }) => id).join(":");

  const productIds = useMemo(() => diverseProducts.map((p) => p.id), [diverseProducts]);
  const { data: dealsMap } = useBatchProductDeals(productIds);

  useEffect(() => {
    if (!productSignature) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setRequestId(createRecommendationRequestId());
    });
    return () => {
      cancelled = true;
    };
  }, [productSignature]);

  const scrollProducts = (direction: "left" | "right") => {
    productsRef.current?.scrollBy({
      left: (direction === "left" ? -1 : 1) * Math.max(280, (productsRef.current?.clientWidth ?? 0) * 0.8),
      behavior: "smooth",
    });
  };

  if (diverseProducts.length === 0) {
    if (isLoading) {
      return (
        <section className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8" aria-busy="true">
          <TrendingSkeleton />
        </section>
      );
    }
    if (!isError) return null;
    return (
      <section className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8" aria-labelledby="good-place-to-start-heading" role="status">
        <div className="rounded-2xl border border-border bg-card/60 px-5 py-6">
          <h2 id="good-place-to-start-heading" className="text-xl font-bold tracking-tight text-foreground">A good place to start</h2>
          <p className="mt-1 text-sm text-muted-foreground">Fresh product picks could not load just now.</p>
          <button type="button" onClick={onRetry} className="mt-3 text-sm font-semibold text-foreground underline underline-offset-4">Try again</button>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8" aria-labelledby="good-place-to-start-heading">
      <div className="mb-6 flex items-start sm:items-end justify-between gap-4">
        <div>
          <h2 id="good-place-to-start-heading" className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            A good place to start
          </h2>
          <Link href="/discover" className="mt-1.5 inline-flex text-sm font-semibold text-foreground underline-offset-4 hover:underline sm:hidden">
            Browse all finds
          </Link>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link href="/discover" className="hidden text-sm font-semibold text-foreground underline-offset-4 hover:underline sm:inline">Browse all finds</Link>
          {diverseProducts.length > 3 && (
            <>
              <button type="button" onClick={() => scrollProducts("left")} aria-label="Previous starter picks" aria-controls="good-place-products" className="flex h-9 w-9 items-center justify-center rounded-full text-foreground transition-colors hover:bg-secondary">
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => scrollProducts("right")} aria-label="Next starter picks" aria-controls="good-place-products" className="flex h-9 w-9 items-center justify-center rounded-full text-foreground transition-colors hover:bg-secondary">
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>

      <div
        id="good-place-products"
        ref={productsRef}
        className="flex snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain pb-4 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
        aria-label="One product from each selected vendor"
      >
        {diverseProducts.map((product, position) => (
          <div key={product.id} className="w-[220px] shrink-0 snap-start sm:w-[250px]">
            <RecommendationProductCard
              product={product}
              deal={dealsMap?.[product.id]?.bestDiscount}
              surface="HOME_GOOD_PLACE_TO_START"
              requestId={requestId}
              sessionId={sessionId}
              position={position}
              priority={position < 2}
            />
            {reasonFor(sources, product.id) && (
              <p className="mt-1.5 px-1 text-[11px] text-muted-foreground">{reasonFor(sources, product.id)}</p>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
