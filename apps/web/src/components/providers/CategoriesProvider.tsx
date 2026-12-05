"use client";

import type { CategoryResponseDto } from "@/api/dto/category";
import { CategoriesContext } from "@/hooks/use-categories-context";
import type { ReactNode } from "react";

/**
 * Gives every storefront page the category tree the server already loaded, so the navigation and
 * the search suggestions never ask the api for it again.
 */
export function CategoriesProvider({
  categories,
  children,
}: {
  categories: CategoryResponseDto[];
  children: ReactNode;
}) {
  return <CategoriesContext.Provider value={categories}>{children}</CategoriesContext.Provider>;
}
