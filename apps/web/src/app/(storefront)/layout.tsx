import { serverGetCategories, serverGetPlatformPromos } from "@/api/server";
import { CategoriesProvider } from "@/components/providers/CategoriesProvider";
import { PromosProvider } from "@/components/providers/PromosProvider";
import type { ReactNode } from "react";

/**
 * Loads what every storefront page shows around its content, once and in parallel, on the server:
 * the category tree for the navigation and the discount campaigns for the banner (both cached, and
 * shared with any page that asks for them in the same request). Pages no longer pass them down and
 * the browser never has to request them to draw the page.
 */
export default async function StorefrontLayout({ children }: { children: ReactNode }) {
  const [categories, promos] = await Promise.all([serverGetCategories(), serverGetPlatformPromos()]);
  return (
    <CategoriesProvider categories={categories}>
      <PromosProvider promos={promos}>{children}</PromosProvider>
    </CategoriesProvider>
  );
}
