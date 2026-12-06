import { Logger } from '@nestjs/common';
import { StockMovementReason } from '@prisma/client';
import {
  InsufficientStockException,
  type StockShortfallItem,
} from '@api/common/errors/insufficient-stock.exception';
import {
  applyStockChanges,
  type StockChange,
} from '@api/modules/inventory/utils/stock-ledger.util';
import type { CheckoutCart, TransactionClient } from './checkout-cart.util';
import { variantLabel } from './order-response.mapper';

/**
 * Takes the stock for every line of the cart through the stock ledger (one guarded update and one ledger
 * line per line, in a fixed order so concurrent checkouts cannot deadlock), or fails with every
 * unavailable line at once. Once one line is short the rest are only read, not locked, so the customer
 * still hears about every shortfall in one answer.
 *
 * `orderId` is the id the order is about to be created with, so each ledger line names its order.
 */
export async function deductStock(
  tx: TransactionClient,
  userId: string,
  cart: CheckoutCart,
  orderId: string,
  logger: Logger,
): Promise<void> {
  const items = cart.cartItems;

  const changes: StockChange[] = items.map((item) => ({
    productId: item.productId,
    variantId: item.variantId ?? null,
    quantity: -item.quantity,
    reason: StockMovementReason.ORDER_PLACED,
    orderId,
    actorType: 'user',
    actorId: userId,
    note: 'Stock deducted during checkout',
    purchasableOnly: true,
    idempotencyKey: `order:${orderId}:item:${item.id}`,
  }));

  const results = await applyStockChanges(tx, changes, {
    stopAtFirstRefusal: true,
  });

  const shortfalls: StockShortfallItem[] = [];
  results.forEach((result, index) => {
    if (result.status !== 'insufficient' && result.status !== 'missing') return;
    const item = items[index];
    shortfalls.push({
      productId: item.productId,
      variantId: item.variantId ?? null,
      name: item.product.name,
      variantLabel: item.variant ? variantLabel(item.variant.options) : null,
      requested: item.quantity,
      available: result.status === 'insufficient' ? result.available : 0,
    });
  });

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
}
