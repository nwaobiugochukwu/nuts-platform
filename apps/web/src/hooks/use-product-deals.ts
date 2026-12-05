"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  publicDiscountService,
  type BatchProductDealsResult,
} from "@/api/services/public-discounts";
import type {
  ProductDealWithVouchers,
  PublicPlatformPromoDto,
  PublicProductDealDto,
} from "@/api/dto/discount";
import { safeDealForSignedInViewer, safeDealsForSignedInViewer } from "@/lib/deal-view";
import { useAuthStore } from "@/zustand/auth";
import { usePromosFromLayout } from "@/hooks/use-promos-context";
import { queryKey } from "@/lib/query-key";

/**
 * Hook to retrieve site-wide promotional campaigns for the header ticker.
 */
export function usePlatformPromos(initialPromosFromPage?: PublicPlatformPromoDto[]) {
  // The page's own list wins; otherwise the storefront layout's, loaded on the server.
  const fromLayout = usePromosFromLayout();
  const initialPromos =
    initialPromosFromPage && initialPromosFromPage.length > 0 ? initialPromosFromPage : fromLayout;
  const isInitialized = useAuthStore((state) => state.isInitialized);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const userId = useAuthStore((state) => state.user?.id);

  // Who is looking decides which campaigns are shown: "first order only" offers
  // must never reach a returning customer. The server-rendered list is fetched
  // anonymously, so it is only trusted for a confirmed guest; for a signed-in
  // customer the server filters by their order history.
  const viewer = !isInitialized ? "pending" : isAuthenticated ? (userId ?? "user") : "guest";
  const isGuest = viewer === "guest";
  const safeInitial = initialPromos?.filter((promo) => !promo.isFirstOrderOnly);

  return useQuery({
    queryKey: [...queryKey.discounts.platformPromos, viewer] as const,
    enabled: isInitialized,
    queryFn: async () => {
      const parse = (raw: unknown): PublicPlatformPromoDto[] => {
        if (Array.isArray(raw)) return raw as PublicPlatformPromoDto[];
        if (
          raw &&
          typeof raw === "object" &&
          "data" in raw &&
          Array.isArray((raw as { data: unknown }).data)
        ) {
          return (raw as { data: PublicPlatformPromoDto[] }).data;
        }
        // An unrecognised body is an error, not "no campaigns": returning [] here
        // would wipe a good banner after a hiccup.
        throw new Error("Unexpected campaigns response");
      };

      if (isAuthenticated) {
        try {
          return parse((await publicDiscountService.getPlatformPromos(true)).data);
        } catch {
          // Session refresh or transient failure: fall back to the public list, minus
          // offers reserved for first-time shoppers (we cannot verify this viewer).
          const list = parse((await publicDiscountService.getPlatformPromos(false)).data);
          return list.filter((promo) => !promo.isFirstOrderOnly);
        }
      }
      return parse((await publicDiscountService.getPlatformPromos(false)).data);
    },
    // Guests can use the SSR list as-is. Everyone else sees only the offers that
    // are safe for any viewer until their own list arrives.
    initialData: isGuest && initialPromos && initialPromos.length > 0 ? initialPromos : undefined,
    placeholderData: isGuest ? undefined : safeInitial,
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 30,
    retry: 1,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/** Who is looking, as part of a cache key, so one person's deals are never shown to another. */
function useViewerKey(): { viewer: string; isGuest: boolean; isInitialized: boolean } {
  const isInitialized = useAuthStore((state) => state.isInitialized);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const userId = useAuthStore((state) => state.user?.id);
  const viewer = !isInitialized ? "pending" : isAuthenticated ? (userId ?? "user") : "guest";
  return { viewer, isGuest: viewer === "guest", isInitialized };
}

/**
 * Discount intelligence and every offer for one product.
 *
 * `initialDeal` is what the server drew the page with (the guest view). A guest keeps it as is and
 * it is not fetched again; a signed-in customer sees it without first-order offers at once and gets
 * their own answer (offers they have used marked) as soon as the sign-in state is known.
 */
export function useProductDeal(productId?: string, initialDeal?: ProductDealWithVouchers | null) {
  const { viewer, isGuest, isInitialized } = useViewerKey();
  const { isAuthenticated } = useAuthStore();

  return useQuery({
    queryKey: [...queryKey.discounts.forProduct(productId ?? ""), viewer] as const,
    queryFn: async () => {
      if (!productId) throw new Error("productId is required");
      return publicDiscountService.getProductDeals(productId, isAuthenticated);
    },
    enabled: Boolean(productId) && isInitialized,
    initialData: isGuest && initialDeal ? initialDeal : undefined,
    placeholderData: !isGuest && initialDeal ? safeDealForSignedInViewer(initialDeal) : undefined,
    staleTime: 180_000,
    gcTime: 300_000,
    refetchOnWindowFocus: false,
  });
}

/**
 * The best deal for many products at once (shelves and lists).
 *
 * `initialDeals` is what the server drew the page with (the guest view), handled like the single
 * product's: a guest keeps it, a signed-in customer sees it without first-order offers until their
 * own answer arrives.
 */
export function useBatchProductDeals(
  productIds: string[],
  initialDeals?: Record<string, PublicProductDealDto>,
) {
  const { viewer, isGuest, isInitialized } = useViewerKey();
  const { isAuthenticated } = useAuthStore();
  const normalizedIds = useMemo(() => {
    return Array.from(new Set(productIds.filter(Boolean))).sort();
  }, [productIds]);

  const batchKey = normalizedIds.join(",");
  const starting = useMemo(() => {
    if (!initialDeals) return undefined;
    const picked = Object.fromEntries(
      normalizedIds.filter((id) => initialDeals[id]).map((id) => [id, initialDeals[id]]),
    );
    // Only a complete set is a head start; a partial one would leave some cards waiting anyway.
    return Object.keys(picked).length === normalizedIds.length && normalizedIds.length > 0
      ? (picked as BatchProductDealsResult)
      : undefined;
  }, [initialDeals, normalizedIds]);

  return useQuery({
    queryKey: [...queryKey.discounts.batch(batchKey), viewer] as const,
    queryFn: async (): Promise<BatchProductDealsResult> => {
      if (normalizedIds.length === 0) return {};
      return publicDiscountService.getBatchProductDeals(normalizedIds, isAuthenticated);
    },
    enabled: normalizedIds.length > 0 && isInitialized,
    initialData: isGuest ? starting : undefined,
    // The key is the exact set of ids on screen, so dismissing or swapping one
    // product changes it. Keep showing the previous deals (looked up per product
    // id) until the new batch arrives, so the other cards' campaign tags do not
    // vanish and reappear. A signed-in customer starts from the safe version of the server's deals.
    placeholderData: (previous) =>
      previous ?? (starting && !isGuest ? safeDealsForSignedInViewer(starting) : undefined),
    staleTime: 180_000,
    gcTime: 300_000,
    // The service already coalesces + caches per product; never re-request on
    // mount/reconnect/failure (react-query's default 3 retries multiplied calls).
    retry: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
