import type { TransactionContext } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import type { EventActor } from '@api/infrastructure/messaging/events/event-envelope.types';
import { stockTransition } from './low-stock.util';

export interface StockChangeFacts {
  productId: string;
  /** Set when the stock that changed belongs to a variant. */
  variantId?: string | null;
  oldStock: number;
  newStock: number;
  /** The product's own `lowStockThreshold` (a variant uses its product's). */
  lowStockThreshold?: number | null;
  reason: string;
  actor?: EventActor;
  /** Cache hints for the cache-invalidation consumer: the product's slug and its store's slug. */
  slug?: string;
  vendorStoreSlug?: string;
}

/**
 * Publishes, in the caller's transaction, what a stock change means: `stock.adjusted` always,
 * and at most one of `product.low_stock_detected`, `product.out_of_stock` or `product.restocked`,
 * decided by the single low-stock rule (`low-stock.util.ts`). Because they are written with the
 * change itself, an alert can no longer be lost after the stock was already changed.
 */
export async function publishStockChange(
  ctx: TransactionContext,
  facts: StockChangeFacts,
): Promise<void> {
  const { productId, oldStock, newStock } = facts;
  const variantId = facts.variantId ?? undefined;
  const actor = facts.actor ?? { type: 'system' as const };
  const aggregate = { type: 'product', id: productId };

  await ctx.publish({
    type: DomainEvents.STOCK_ADJUSTED,
    aggregate,
    actor,
    payload: {
      productId,
      ...(variantId ? { variantId } : {}),
      oldStock,
      newStock,
      reason: facts.reason,
      ...(facts.slug ? { slug: facts.slug } : {}),
      ...(facts.vendorStoreSlug
        ? { vendorStoreSlug: facts.vendorStoreSlug }
        : {}),
    },
  });

  const transition = stockTransition(
    oldStock,
    newStock,
    facts.lowStockThreshold,
  );
  if (transition.lowStock) {
    await ctx.publish({
      type: DomainEvents.PRODUCT_LOW_STOCK_DETECTED,
      aggregate,
      actor,
      payload: {
        productId,
        currentStock: newStock,
        ...(variantId ? { variantId } : {}),
      },
    });
  } else if (transition.outOfStock) {
    await ctx.publish({
      type: DomainEvents.PRODUCT_OUT_OF_STOCK,
      aggregate,
      actor,
      payload: { productId, ...(variantId ? { variantId } : {}) },
    });
  } else if (transition.restocked) {
    await ctx.publish({
      type: DomainEvents.PRODUCT_RESTOCKED,
      aggregate,
      actor,
      payload: { productId, ...(variantId ? { variantId } : {}) },
    });
  }
}
