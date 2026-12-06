import { ConflictException } from '@nestjs/common';
import { restoreOrderStock } from '../utils/restore-order-stock.util';

const makeTx = () => ({
  $queryRaw: jest.fn(),
  $executeRaw: jest.fn().mockResolvedValue(1),
  stockHistory: {
    create: jest.fn().mockResolvedValue({}),
    findUnique: jest.fn().mockResolvedValue(null),
  },
  product: { findUnique: jest.fn() },
  productVariant: { findUnique: jest.fn() },
});

const items = [
  { id: 'oi-b', productId: 'p2', variantId: 'var-2', quantity: 1 },
  { id: 'oi-a', productId: 'p1', variantId: null, quantity: 2 },
];

describe('restoreOrderStock', () => {
  it('puts every item back through the ledger and says what it restored', async () => {
    const tx = makeTx();
    tx.$queryRaw
      .mockResolvedValueOnce([{ productId: 'p1', oldStock: 3, newStock: 5 }])
      .mockResolvedValueOnce([{ productId: 'p2', oldStock: 0, newStock: 1 }]);

    const restored = await restoreOrderStock(
      tx as never,
      'ord-1',
      items,
      'ORDER_CANCELLED',
      'Stock restored after order cancellation',
    );

    expect(restored).toEqual([
      { productId: 'p2', variantId: 'var-2', quantity: 1 },
      { productId: 'p1', variantId: null, quantity: 2 },
    ]);
    expect(tx.stockHistory.create).toHaveBeenCalledTimes(2);
    expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
      reason: 'ORDER_CANCELLED',
      orderId: 'ord-1',
      description: 'Stock restored after order cancellation',
      idempotencyKey: 'order:ord-1:item:oi-a:return',
    });
  });

  it('skips a line that was already returned, so a repeat never adds stock twice', async () => {
    const tx = makeTx();
    tx.stockHistory.findUnique.mockResolvedValue({ id: 'already' });

    const restored = await restoreOrderStock(
      tx as never,
      'ord-1',
      items,
      'ORDER_REFUNDED',
    );

    expect(restored).toEqual([]);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.stockHistory.create).not.toHaveBeenCalled();
  });

  it('fails loudly when a product or variant is gone, so the whole restore rolls back and retries', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([]);
    tx.product.findUnique.mockResolvedValue(null);
    tx.productVariant.findUnique.mockResolvedValue(null);

    await expect(
      restoreOrderStock(tx as never, 'ord-1', items, 'ORDER_EXPIRED'),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
