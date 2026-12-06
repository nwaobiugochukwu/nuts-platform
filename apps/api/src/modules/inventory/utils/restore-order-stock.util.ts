import { ConflictException } from '@nestjs/common';
import { Prisma, StockMovementReason, StockPool } from '@prisma/client';
import { applyStockChanges, type StockChange } from './stock-ledger.util';

export interface RestoredStockLine {
  productId: string;
  variantId: string | null;
  quantity: number;
}

/**
 * Puts the stock of an order back through the stock ledger, in the ledger's fixed lock order so concurrent
 * restores cannot deadlock. Each unit goes back to the pool it was taken from: the order's own ledger lines
 * say which (NUTS House stock to NUTS House, the vendor's to the vendor). An order placed before the ledger
 * has no such lines; its items go back to the vendor's stock. A line already restored is recognised and
 * skipped, so a repeated event can never add stock twice. Returns the lines actually restored, so the caller
 * can publish the matching facts in the same transaction.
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
  const taken = await tx.stockHistory.findMany({
    where: { orderId, reason: StockMovementReason.ORDER_PLACED },
    select: {
      id: true,
      productId: true,
      variantId: true,
      adjustment: true,
      pool: true,
    },
    orderBy: { id: 'asc' },
  });

  const lines: Array<{ key: string; change: StockChange }> =
    taken.length > 0
      ? taken.map((line) => ({
          key: line.id,
          change: {
            productId: line.productId,
            variantId: line.variantId,
            quantity: -line.adjustment,
            pool: line.pool,
            reason,
            orderId,
            actorType: 'system',
            ...(note ? { note } : {}),
            idempotencyKey: `order:${orderId}:line:${line.id}:return`,
          },
        }))
      : items.map((item) => ({
          key: item.id,
          change: {
            productId: item.productId,
            variantId: item.variantId,
            quantity: item.quantity,
            pool: StockPool.VENDOR,
            reason,
            orderId,
            actorType: 'system',
            ...(note ? { note } : {}),
            idempotencyKey: `order:${orderId}:item:${item.id}:return`,
          },
        }));

  const results = await applyStockChanges(
    tx,
    lines.map((line) => line.change),
  );

  const restored: RestoredStockLine[] = [];
  results.forEach((result, index) => {
    const change = lines[index].change;
    if (result.status === 'applied') {
      restored.push({
        productId: result.productId,
        variantId: result.variantId,
        quantity: change.quantity,
      });
    } else if (result.status !== 'duplicate') {
      // Putting stock back never legitimately fails: the product or variant is gone.
      throw new ConflictException(
        `Unable to restore stock for ${change.variantId ? `variant ${change.variantId}` : `product ${change.productId}`}.`,
      );
    }
  });
  return restored;
}
