/** How many units count as "few left" unless the product sets its own level. */
export const DEFAULT_LOW_STOCK_THRESHOLD = 5;

/**
 * The words a shopper is shown for a quantity: "In stock", "Few items left" (at or under the product's own
 * low-stock level) or "Out of stock". `stockLeft` is the number to show next to "Few items left" and is null
 * otherwise, so a shopper is only ever told an exact quantity when it is low.
 */
export function getStockStatus(
  stock: number,
  isActive: boolean,
  lowStockThreshold: number = DEFAULT_LOW_STOCK_THRESHOLD,
): { inStock: boolean; stockStatus: string; stockLeft: number | null } {
  const inStock = isActive && stock > 0;
  let stockStatus = 'Out of stock';

  if (!isActive) {
    stockStatus = 'Inactive';
    return { inStock, stockStatus, stockLeft: null };
  }

  if (stock > lowStockThreshold) {
    stockStatus = 'In stock';
  } else if (stock > 0) {
    stockStatus = 'Few items left';
  }

  return {
    inStock,
    stockStatus,
    stockLeft: stockStatus === 'Few items left' ? stock : null,
  };
}
