"use client";

import type { CategoryResponseDto } from "@/api/dto/category";
import { createContext, useContext } from "react";

/** The category tree the storefront layout loaded on the server (see `CategoriesProvider`). */
export const CategoriesContext = createContext<CategoryResponseDto[]>([]);

/** The tree from the nearest provider (an empty list outside the storefront). */
export function useCategoriesFromLayout(): CategoryResponseDto[] {
  return useContext(CategoriesContext);
}
