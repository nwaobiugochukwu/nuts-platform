import { serverFetch } from "@/api/core/server-fetcher";
import type { ProductCardDto } from "@/api/dto/product";
import { cache } from "react";

/**
 * Products related to one product (bought together, same category or store), the same for every
 * visitor. Loaded on the server so the product page arrives with its shelf instead of fetching it in
 * the browser after the page has loaded.
 */
export const serverGetRelatedProducts = cache(async function serverGetRelatedProducts(
  productId: string,
): Promise<ProductCardDto[]> {
  if (!productId) return [];
  try {
    const data = await serverFetch<ProductCardDto[]>(
      `/recommendations/${encodeURIComponent(productId)}/related`,
      { revalidate: 60, tags: ["products", `product:${productId}`, "recommendations"] },
    );
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
});
