import { serverFetch } from "@/api/core/server-fetcher";
import type { CartResponseDto, DiscountPreviewDto } from "@/api/dto/cart";

/**
 * Server-side Cart retrieval forwarding session cookies.
 */
export async function serverGetCart(): Promise<CartResponseDto | null> {
  return serverFetch<CartResponseDto>("/cart", {
    revalidate: 0,
    forwardCookies: true,
  });
}

/** The offers that apply to this cart without a code, so the checkout total is right at first paint. */
export async function serverPreviewAutomaticDiscounts(): Promise<DiscountPreviewDto | null> {
  return serverFetch<DiscountPreviewDto>("/cart/discount-preview?automatic=1", {
    revalidate: 0,
    forwardCookies: true,
  });
}
