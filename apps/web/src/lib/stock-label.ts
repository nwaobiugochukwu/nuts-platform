/** How many units count as "few left" when the product does not say. */
export const DEFAULT_LOW_STOCK = 5;

export type StockLabel =
  | { kind: "in"; text: "In stock" }
  | { kind: "few"; text: string; left: number | null }
  | { kind: "out"; text: "Out of stock" };

/**
 * The words a shopper sees for stock: "In stock", "Few left (3)" or "Out of stock". An exact number is only ever
 * shown when it is low. The server's wording (`stockStatus`, `stockLeft`) is used when it is there; otherwise
 * the label is worked out from the number against the low-stock level.
 */
export function stockLabel(input: {
  stockStatus?: string | null;
  stockLeft?: number | null;
  stock?: number | null;
  lowStock?: number;
}): StockLabel {
  const status = input.stockStatus ?? undefined;
  if (status === "Out of stock" || status === "Inactive") {
    return { kind: "out", text: "Out of stock" };
  }
  const few = (left: number | null | undefined): StockLabel => {
    const n = typeof left === "number" && left > 0 ? left : null;
    return { kind: "few", text: n === null ? "Few left" : `Few left (${n})`, left: n };
  };
  if (status === "Few items left") return few(input.stockLeft ?? input.stock);
  if (status === "In stock") return { kind: "in", text: "In stock" };

  const stock = input.stock ?? 0;
  if (stock <= 0) return { kind: "out", text: "Out of stock" };
  if (stock <= (input.lowStock ?? DEFAULT_LOW_STOCK)) return few(stock);
  return { kind: "in", text: "In stock" };
}
