import { serverFetch } from "@/api/core/server-fetcher";
import type { CategoryResponseDto } from "@/api/dto/category";
import { cache } from "react";

/**
 * Server-side public categories fetch.
 * Cached with 1 hour revalidation and per-request memoization.
 */
export const serverGetCategories = cache(async function serverGetCategories(): Promise<CategoryResponseDto[]> {
  const data = await serverFetch<CategoryResponseDto[]>("/categories", {
    revalidate: 3600,
    tags: ["categories"],
  });
  return Array.isArray(data) ? data : [];
});

