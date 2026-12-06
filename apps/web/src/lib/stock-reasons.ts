/** What a ledger line's reason means, in words a vendor or NUTS House staff member reads. */
export const STOCK_REASON_LABEL: Record<string, string> = {
  OPENING_BALANCE: "Opening balance",
  LEGACY: "Earlier record",
  PRODUCT_CREATED: "Added with the product",
  VENDOR_SET: "Changed by the store",
  ADMIN_ADJUSTMENT: "Adjusted by an administrator",
  ORDER_PLACED: "Taken for an order",
  ORDER_CANCELLED: "Returned: order cancelled",
  ORDER_EXPIRED: "Returned: order expired unpaid",
  ORDER_REFUNDED: "Returned: order refunded",
  STOCK_IN: "Counted in at NUTS House",
  COUNT_CORRECTION: "Corrected after a count",
  DAMAGE: "Written off: damaged",
  LOSS: "Written off: lost",
  FOUND: "Found",
  RETURN_RESTOCK: "Returned by a customer",
};

export function stockReasonLabel(reason: string): string {
  return STOCK_REASON_LABEL[reason] ?? reason.toLowerCase().replace(/_/g, " ");
}

/** "NUTS House" or, for the store's own view, "With you"; the admin view says "With the store". */
export function stockPoolLabel(pool: string, viewer: "vendor" | "admin"): string {
  if (pool === "NUTS_HOUSE") return "NUTS House";
  return viewer === "vendor" ? "With you" : "With the store";
}

/** "+10" or "−2": the sign always shown, a real minus sign for a reduction. */
export function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0";
}
