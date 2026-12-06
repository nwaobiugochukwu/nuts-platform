import { ConflictException } from '@nestjs/common';
import { Prisma, StockMovementReason } from '@prisma/client';
import { applyStockChanges, type StockChange } from './stock-ledger.util';

export interface RestoredStockLine {
  productId: string;
  variantId: string | null;
  quantity: number;
}

/**
 * Puts the stock of every item of an order back through the stock ledger, in the ledger's fixed lock order so
 * concurrent restores cannot deadlock. A line that was already restored (same order item) is recognised and
 * skipped, so a repeated event can never add the stock twice. Returns the lines actually restored, so the
 * caller can publish the matching facts in the same transaction.
 */
export async function restoreOrderStock(
  tx: Prisma.TransactionClient,
  orderId: string,
  items: ReadonlyArray<{
    id: string;
    productId: string;
    variantId: string | null;
    quantity: number;
  }>,
  reason: Extract<
    StockMovementReason,
    'ORDER_CANCELLED' | 'ORDER_EXPIRED' | 'ORDER_REFUNDED'
  >,
  note?: string,
): Promise<RestoredStockLine[]> {
  const changes: StockChange[] = items.map((item) => ({
    productId: item.productId,
    variantId: item.variantId,
    quantity: item.quantity,
    reason,
    orderId,
    actorType: 'system',
    ...(note ? { note } : {}),
    idempotencyKey: `order:${orderId}:item:${item.id}:return`,
  }));

  const results = await applyStockChanges(tx, changes);

  const restored: RestoredStockLine[] = [];
  results.forEach((result, index) => {
    const item = items[index];
    if (result.status === 'applied') {
      restored.push({
        productId: result.productId,
        variantId: result.variantId,
        quantity: item.quantity,
      });
    } else if (result.status !== 'duplicate') {
      // Putting stock back never legitimately fails: the product or variant is gone.
      throw new ConflictException(
        `Unable to restore stock for ${item.variantId ? `variant ${item.variantId}` : `product ${item.productId}`}.`,
      );
    }
  });
  return restored;
}
