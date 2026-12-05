import { serverFetch } from "@/api/core/server-fetcher";
import type { ProductDealWithVouchers, PublicPlatformPromoDto, PublicProductDealDto } from "@/api/dto/discount";
import { cache } from "react";

/**
 * Server-side public platform promotional campaigns fetch.
 * Cached with 120s revalidation and per-request memoization.
 */
export const serverGetPlatformPromos = cache(
  async function serverGetPlatformPromos(): Promise<PublicPlatformPromoDto[]> {
    try {
      const data = await serverFetch<PublicPlatformPromoDto[]>(
        "/public/discounts/campaigns",
        {
          revalidate: 120,
          tags: ["discounts", "platform-promos"],
        },
      );
      if (Array.isArray(data)) return data;
      if (
        data &&
        typeof data === "object" &&
        "data" in data &&
        Array.isArray((data as { data: unknown }).data)
      ) {
        return (data as { data: PublicPlatformPromoDto[] }).data;
      }
      return [];
    } catch {
      return [];
    }
  },
);

const loadProductDeals = cache(async function loadProductDeals(
  idsKey: string,
  includeVouchers: boolean,
): Promise<Record<string, PublicProductDealDto>> {
  if (!idsKey) return {};
  const query = new URLSearchParams({ productIds: idsKey });
  if (includeVouchers) query.set("include", "vouchers");
  try {
    const data = await serverFetch<Record<string, PublicProductDealDto>>(
      `/public/discounts/product-deals?${query.toString()}`,
      { revalidate: 60, tags: ["discounts", "product-deals"] },
    );
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
});

/**
 * The deals on one or many products as a guest sees them (the same route the browser uses). A
 * signed-in customer's own view (first-order offers hidden, used offers marked) is fetched in the
 * browser afterwards; see `safeDealsForSignedInViewer`.
 */
export async function serverGetProductDeals(
  productIds: string[],
  includeVouchers = false,
): Promise<Record<string, PublicProductDealDto>> {
  const ids = [...new Set(productIds.filter(Boolean))].sort().slice(0, 100);
  return loadProductDeals(ids.join(","), includeVouchers);
}

/** One product's deal with every offer on it (the product page), or `null` when none came back. */
export async function serverGetProductDealWithVouchers(
  productId: string,
): Promise<ProductDealWithVouchers | null> {
  const deals = await serverGetProductDeals([productId], true);
  const deal = deals[productId];
  return deal && Array.isArray(deal.allVouchers) ? (deal as ProductDealWithVouchers) : null;
}
