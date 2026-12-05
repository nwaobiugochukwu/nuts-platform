"use client";

import type { CategoryResponseDto } from "@/api/dto/category";
import { categoryService } from "@/api/services/category";
import { useCategoriesFromLayout } from "@/hooks/use-categories-context";
import { queryKey } from "@/lib/query-key";
import { useQuery } from "@tanstack/react-query";

/**
 * The category tree. It comes from the page when the page passed it, otherwise from the storefront
 * layout, which loaded it on the server. Only a screen with neither (a vendor or admin screen that
 * shows a category picker) asks the api, and then once per session.
 */
export function usePublicCategories(
  initialCategories?: CategoryResponseDto[],
  enabled = true,
) {
  const fromLayout = useCategoriesFromLayout();
  const known =
    initialCategories && initialCategories.length > 0 ? initialCategories : fromLayout;
  const hasKnown = known.length > 0;

  return useQuery({
    queryKey: queryKey.category.list(),
    queryFn: async () => {
      const { data } = await categoryService.getAll();
      return Array.isArray(data) ? data : [];
    },
    initialData: hasKnown ? known : undefined,
    enabled: enabled && !hasKnown,
    staleTime: Infinity,
    gcTime: 1000 * 60 * 60 * 24, // 24 hours
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
