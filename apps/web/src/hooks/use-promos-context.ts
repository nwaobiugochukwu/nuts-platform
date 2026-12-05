"use client";

import type { PublicPlatformPromoDto } from "@/api/dto/discount";
import { createContext, useContext } from "react";

/** The campaigns the storefront layout loaded on the server (see `PromosProvider`), as a guest sees them. */
export const PromosContext = createContext<PublicPlatformPromoDto[]>([]);

/** The server-loaded campaigns (an empty list outside the storefront). */
export function usePromosFromLayout(): PublicPlatformPromoDto[] {
  return useContext(PromosContext);
}
