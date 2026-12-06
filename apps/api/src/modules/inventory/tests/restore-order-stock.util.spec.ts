import { ConflictException } from '@nestjs/common';
import { restoreOrderStock } from '../utils/restore-order-stock.util';

const makeTx = (taken: unknown[] = []) => ({
  $queryRaw: jest.fn(),
  $executeRaw: jest.fn().mockResolvedValue(1),
  stockHistory: {
    create: jest.fn().mockResolvedValue({}),
    findUnique: jest.fn().mockResolvedValue(null),
    findMany: jest.fn().mockResolvedValue(taken),
  },
  product: { findUnique: jest.fn() },
  productVariant: { findUnique: jest.fn() },
});

const items = [
  { id: 'oi-b', productId: 'p2', variantId: 'var-2', quantity: 1 },
  { id: 'oi-a', productId: 'p1', variantId: null, quantity: 2 },
];

describe('restoreOrderStock from the order\u2019s own ledger lines', () => {
  it('returns each unit to the pool it was taken from', async () => {
    const tx = makeTx([
      {
        id: 'l1',
        productId: 'p1',
        variantId: null,
        adjustment: -3,
        pool: 'NUTS_HOUSE',
      },
      {
        id: 'l2',
        productId: 'p1',
        variantId: null,
        adjustment: -2,
        pool: 'VENDOR',
      },
    ]);
    tx.$queryRaw
      .mockResolvedValueOnce([{ productId: 'p1', oldStock: 4, newStock: 7 }])
      .mockResolvedValueOnce([{ productId: 'p1', oldStock: 7, newStock: 9 }]);

    const restored = await restoreOrderStock(
      tx as never,
      'ord-1',
      items,
      'ORDER_CANCELLED',
      'Stock restored',
    );

    expect(tx.stockHistory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orderId: 'ord-1', reason: 'ORDER_PLACED' },
      }),
    );
    expect(restored).toEqual([
      { productId: 'p1', variantId: null, quantity: 3 },
      { productId: 'p1', variantId: null, quantity: 2 },
    ]);
    const lines = tx.stockHistory.create.mock.calls.map((c: any) => c[0].data);
    expect(lines.map((l: any) => [l.pool, l.adjustment, l.reason])).toEqual([
      ['NUTS_HOUSE', 3, 'ORDER_CANCELLED'],
      ['VENDOR', 2, 'ORDER_CANCELLED'],
    ]);
    expect(lines[0].idempotencyKey).toBe('order:ord-1:line:l1:return');
  });

  it('an order placed before the ledger has no such lines: its items go back to the vendor', async () => {
    const tx = makeTx([]);
    tx.$queryRaw
      .mockResolvedValueOnce([{ productId: 'p1', oldStock: 3, newStock: 5 }])
      .mockResolvedValueOnce([{ productId: 'p2', oldStock: 0, newStock: 1 }]);

    const restored = await restoreOrderStock(
      tx as never,
      'ord-1',
      items,
      'ORDER_EXPIRED',
    );

    // Answered in the order the items were given; the rows themselves were locked in the ledger's fixed order.
    expect(restored).toEqual([
      { productId: 'p2', variantId: 'var-2', quantity: 1 },
      { productId: 'p1', variantId: null, quantity: 2 },
    ]);
    expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
      pool: 'VENDOR',
      reason: 'ORDER_EXPIRED',
      idempotencyKey: 'order:ord-1:item:oi-a:return',
    });
  });

  it('skips a line that was already returned, so a repeat never adds stock twice', async () => {
    const tx = makeTx([
      {
        id: 'l1',
        productId: 'p1',
        variantId: null,
        adjustment: -2,
        pool: 'VENDOR',
      },
    ]);
    tx.stockHistory.findUnique.mockResolvedValue({ id: 'already' });

    expect(
      await restoreOrderStock(tx as never, 'ord-1', items, 'ORDER_REFUNDED'),
    ).toEqual([]);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.stockHistory.create).not.toHaveBeenCalled();
  });

  it('fails loudly when a product or variant is gone, so the whole restore rolls back and retries', async () => {
    const tx = makeTx([
      {
        id: 'l1',
        productId: 'p1',
        variantId: null,
        adjustment: -2,
        pool: 'VENDOR',
      },
    ]);
    tx.$queryRaw.mockResolvedValue([]);
    tx.product.findUnique.mockResolvedValue(null);

    await expect(
      restoreOrderStock(tx as never, 'ord-1', items, 'ORDER_EXPIRED'),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
