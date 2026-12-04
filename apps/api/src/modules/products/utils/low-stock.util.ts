import { LOW_STOCK } from '@api/common/constants';

/**
 * The one definition of "low stock" for the whole platform (alerts, analytics, dashboards).
 *
 * An item is low when it still has stock but at most `threshold` units: `0 < stock <= threshold`.
 * The threshold is the product's own `lowStockThreshold` when it is a positive whole number, and
 * the platform default (`LOW_STOCK.THRESHOLD`) otherwise. A variant uses its product's threshold.
 * Zero stock is not "low": it is out of stock, which has its own event.
 */
export function effectiveLowStockThreshold(threshold?: number | null): number {
  return typeof threshold === 'number' &&
    Number.isInteger(threshold) &&
    threshold > 0
    ? threshold
    : LOW_STOCK.THRESHOLD;
}

export function isLowStock(stock: number, threshold?: number | null): boolean {
  return stock > 0 && stock <= effectiveLowStockThreshold(threshold);
}

/** What a stock change means for alerts. At most one of these is true. */
export interface StockTransition {
  /** Stock fell to or below the threshold (and is still above zero). */
  lowStock: boolean;
  /** Stock fell to zero. */
  outOfStock: boolean;
  /** Stock rose from zero. */
  restocked: boolean;
}

export function stockTransition(
  oldStock: number,
  newStock: number,
  threshold?: number | null,
): StockTransition {
  return {
    lowStock: newStock < oldStock && isLowStock(newStock, threshold),
    outOfStock: oldStock > 0 && newStock <= 0,
    restocked: oldStock <= 0 && newStock > 0,
  };
}
