import { serverGetCategories } from "@/api/server";
import { CategoriesProvider } from "@/components/providers/CategoriesProvider";
import type { ReactNode } from "react";

/**
 * Loads the category tree once for every storefront page (cached, and shared with any page that asks
 * for it in the same request), and hands it to the navigation through context. Pages no longer pass
 * it down, and the browser never has to request it for the navigation.
 */
export default async function StorefrontLayout({ children }: { children: ReactNode }) {
  const categories = await serverGetCategories();
  return <CategoriesProvider categories={categories}>{children}</CategoriesProvider>;
}
