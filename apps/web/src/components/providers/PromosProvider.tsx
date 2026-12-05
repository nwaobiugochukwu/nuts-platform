"use client";

import type { PublicPlatformPromoDto } from "@/api/dto/discount";
import { PromosContext } from "@/hooks/use-promos-context";
import type { ReactNode } from "react";

/**
 * Gives every storefront page the discount campaigns the server already loaded, so the banner is
 * drawn with the page instead of being fetched in the browser after it. What is shown to a signed-in
 * customer is filtered and refreshed in the browser (see `usePlatformPromos`).
 */
export function PromosProvider({
  promos,
  children,
}: {
  promos: PublicPlatformPromoDto[];
  children: ReactNode;
}) {
  return <PromosContext.Provider value={promos}>{children}</PromosContext.Provider>;
}
