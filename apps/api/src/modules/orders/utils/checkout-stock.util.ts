import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  InsufficientStockException,
  type StockShortfallItem,
} from '@api/common/errors/insufficient-stock.exception';
import type { CheckoutCart, TransactionClient } from './checkout-cart.util';
import { variantLabel } from './order-response.mapper';

/**
 * Takes the stock for every line, one inventory row at a time in a fixed order (so concurrent
 * checkouts cannot deadlock), or fails with every unavailable line at once.
 */
export async function deductStock(
  tx: TransactionClient,
  userId: string,
  cart: CheckoutCart,
  logger: Logger,
): Promise<void> {
  // ---------------------------------------------------------------
  // INVENTORY
  // ---------------------------------------------------------------

  const stockHistoryRows: Prisma.StockHistoryCreateManyInput[] = [];

  /**
   * Deduct stock one inventory row at a time in deterministic order.
   *
   * Deterministic row lock ordering eliminates PostgreSQL deadlocks (SQLSTATE 40P01)
   * when multiple users concurrently check out overlapping sets of items.
   */
  const itemsToDeduct = [...cart.cartItems].sort((a, b) => {
    const aKey = a.variantId ?? a.productId;
    const bKey = b.variantId ?? b.productId;
    return aKey.localeCompare(bKey);
  });

  const shortfalls: StockShortfallItem[] = [];

  for (const item of itemsToDeduct) {
    const label = item.variant ? variantLabel(item.variant.options) : null;

    const toShortfall = (available: number): StockShortfallItem => ({
      productId: item.productId,
      variantId: item.variantId ?? null,
      name: item.product.name,
      variantLabel: label,
      requested: item.quantity,
      available,
    });

    /**
     * Once any line has failed, this transaction is guaranteed to roll
     * back. Stop acquiring row locks (which would only increase
     * contention for other shoppers) and fall back to non-blocking MVCC
     * reads so the customer gets every unavailable line in one response.
     */
    if (shortfalls.length > 0) {
      const available = await readLiveStock(tx, item.productId, item.variantId);

      if (available < item.quantity) {
        shortfalls.push(toShortfall(available));
      }

      continue;
    }

    if (item.variantId) {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          productId: string;
          oldStock: number;
          newStock: number;
        }>
      >(
        Prisma.sql`
          UPDATE "product_variants"
          SET
            "stock" = "stock" - ${item.quantity},
            "updatedAt" = NOW()
          WHERE
            "id" = ${item.variantId}
            AND "isActive" = true
            AND "isDeleted" = false
            AND "stock" >= ${item.quantity}
          RETURNING
            "id",
            "productId",
            ("stock" + ${item.quantity}) AS "oldStock",
            "stock" AS "newStock"
        `,
      );

      if (rows.length !== 1) {
        shortfalls.push(
          toShortfall(await readLiveStock(tx, item.productId, item.variantId)),
        );
        continue;
      }

      stockHistoryRows.push({
        productId: item.productId,
        variantId: item.variantId,
        adjustment: -item.quantity,
        oldStockQuantity: rows[0].oldStock,
        newStockQuantity: rows[0].newStock,
        description: 'Stock deducted during checkout',
      });
    } else {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          oldStock: number;
          newStock: number;
        }>
      >(
        Prisma.sql`
          UPDATE "products"
          SET
            "stock" = "stock" - ${item.quantity},
            "updatedAt" = NOW()
          WHERE
            "id" = ${item.productId}
            AND "isActive" = true
            AND "isDeleted" = false
            AND "stock" >= ${item.quantity}
          RETURNING
            "id",
            ("stock" + ${item.quantity}) AS "oldStock",
            "stock" AS "newStock"
        `,
      );

      if (rows.length !== 1) {
        shortfalls.push(
          toShortfall(await readLiveStock(tx, item.productId, null)),
        );
        continue;
      }

      stockHistoryRows.push({
        productId: item.productId,
        adjustment: -item.quantity,
        oldStockQuantity: rows[0].oldStock,
        newStockQuantity: rows[0].newStock,
        description: 'Stock deducted during checkout',
      });
    }
  }

  if (shortfalls.length > 0) {
    logger.warn(
      {
        event: 'checkout.insufficient_stock',
        userId,
        cartId: cart.id,
        items: shortfalls.map((s) => ({
          productId: s.productId,
          variantId: s.variantId,
          requested: s.requested,
          available: s.available,
        })),
      },
      'Checkout rejected: insufficient stock',
    );

    // Rolls back every stock decrement already applied in this tx.
    throw new InsufficientStockException(shortfalls);
  }

  if (stockHistoryRows.length) {
    await tx.stockHistory.createMany({
      data: stockHistoryRows,
    });
  }
}

/**
 * Reads currently sellable stock for a line without taking a row lock.
 *
 * Used only to build an accurate INSUFFICIENT_STOCK response after the
 * authoritative conditional UPDATE has already failed. Inactive/deleted
 * inventory is reported as 0 because it cannot be purchased.
 */
async function readLiveStock(
  tx: TransactionClient,
  productId: string,
  variantId: string | null,
): Promise<number> {
  const row = variantId
    ? await tx.productVariant.findUnique({
        where: { id: variantId },
        select: { stock: true, isActive: true, isDeleted: true },
      })
    : await tx.product.findUnique({
        where: { id: productId },
        select: { stock: true, isActive: true, isDeleted: true },
      });

  if (!row || !row.isActive || row.isDeleted) {
    return 0;
  }

  return Math.max(0, row.stock);
}
