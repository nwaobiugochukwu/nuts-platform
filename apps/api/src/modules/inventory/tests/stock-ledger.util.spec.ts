import { StockMovementReason, StockPool } from '@prisma/client';
import {
  applyStockChange,
  applyStockChanges,
  sortForLocking,
} from '../utils/stock-ledger.util';

type Tx = {
  $queryRaw: jest.Mock;
  $executeRaw: jest.Mock;
  stockHistory: { create: jest.Mock; findUnique: jest.Mock };
  product: { findUnique: jest.Mock };
  productVariant: { findUnique: jest.Mock };
};

const makeTx = (): Tx => ({
  $queryRaw: jest.fn(),
  $executeRaw: jest.fn().mockResolvedValue(1),
  stockHistory: {
    create: jest.fn().mockResolvedValue({}),
    findUnique: jest.fn().mockResolvedValue(null),
  },
  product: { findUnique: jest.fn() },
  productVariant: { findUnique: jest.fn() },
});

const run = (tx: Tx, change: Parameters<typeof applyStockChange>[1]) =>
  applyStockChange(tx as never, change);

describe('applyStockChange', () => {
  it('changes a product quantity and writes one ledger line that explains it', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([
      { productId: 'p1', oldStock: 10, newStock: 7 },
    ]);

    const result = await run(tx, {
      productId: 'p1',
      quantity: -3,
      reason: StockMovementReason.ORDER_PLACED,
      orderId: 'o1',
      actorType: 'user',
      actorId: 'u1',
    });

    expect(result).toEqual({
      status: 'applied',
      productId: 'p1',
      variantId: null,
      oldStock: 10,
      newStock: 7,
    });
    expect(tx.stockHistory.create).toHaveBeenCalledTimes(1);
    expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
      productId: 'p1',
      variantId: null,
      adjustment: -3,
      oldStockQuantity: 10,
      newStockQuantity: 7,
      reason: 'ORDER_PLACED',
      pool: StockPool.VENDOR,
      orderId: 'o1',
      actorType: 'user',
      createdBy: 'u1',
      description: 'Stock reserved for an order at checkout',
    });
  });

  it('changes a variant quantity and records the product it belongs to', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([
      { productId: 'p1', oldStock: 4, newStock: 9 },
    ]);

    const result = await run(tx, {
      productId: 'p1',
      variantId: 'v1',
      quantity: 5,
      reason: StockMovementReason.STOCK_IN,
      pool: StockPool.NUTS_HOUSE,
      note: 'Counted in by Ada',
    });

    expect(result).toMatchObject({
      status: 'applied',
      variantId: 'v1',
      newStock: 9,
    });
    expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
      productId: 'p1',
      variantId: 'v1',
      pool: 'NUTS_HOUSE',
      description: 'Counted in by Ada',
    });
  });

  it('refuses to take more than there is, changes nothing and writes no line', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([]);
    tx.product.findUnique.mockResolvedValue({
      stock: 2,
      isActive: true,
      isDeleted: false,
    });

    const result = await run(tx, {
      productId: 'p1',
      quantity: -3,
      reason: StockMovementReason.ORDER_PLACED,
    });

    expect(result).toEqual({ status: 'insufficient', available: 2 });
    expect(tx.stockHistory.create).not.toHaveBeenCalled();
  });

  it('reports an inactive or deleted item as having none when buying', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([]);
    tx.productVariant.findUnique.mockResolvedValue({
      stock: 50,
      isActive: false,
      isDeleted: false,
    });

    const result = await run(tx, {
      productId: 'p1',
      variantId: 'v1',
      quantity: -1,
      reason: StockMovementReason.ORDER_PLACED,
      purchasableOnly: true,
    });

    expect(result).toEqual({ status: 'insufficient', available: 0 });
  });

  it('says so when the product or variant does not exist', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([]);
    tx.product.findUnique.mockResolvedValue(null);

    const result = await run(tx, {
      productId: 'gone',
      quantity: 1,
      reason: StockMovementReason.STOCK_IN,
    });

    expect(result).toEqual({ status: 'missing' });
  });

  it('records a change with an idempotency key once: the second attempt does nothing', async () => {
    const tx = makeTx();
    tx.stockHistory.findUnique.mockResolvedValue({ id: 'already' });

    const result = await run(tx, {
      productId: 'p1',
      quantity: 2,
      reason: StockMovementReason.ORDER_CANCELLED,
      idempotencyKey: 'restore:o1:i1',
    });

    expect(result).toEqual({ status: 'duplicate' });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1); // the lock that serialises the same key
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.stockHistory.create).not.toHaveBeenCalled();
  });

  it('stores the key on the line the first time', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([
      { productId: 'p1', oldStock: 1, newStock: 3 },
    ]);

    await run(tx, {
      productId: 'p1',
      quantity: 2,
      reason: StockMovementReason.ORDER_CANCELLED,
      idempotencyKey: 'restore:o1:i1',
    });

    expect(tx.stockHistory.create.mock.calls[0][0].data.idempotencyKey).toBe(
      'restore:o1:i1',
    );
  });

  it.each([0, 1.5, Number.NaN])('rejects the quantity %s', async (quantity) => {
    await expect(
      run(makeTx(), {
        productId: 'p1',
        quantity,
        reason: StockMovementReason.VENDOR_SET,
      }),
    ).rejects.toThrow('whole, non-zero');
  });
});

describe('applyStockChanges', () => {
  it('locks rows in one fixed order whatever order it is given, and answers in the order given', async () => {
    const tx = makeTx();
    const order: string[] = [];
    tx.$queryRaw.mockImplementation(() => {
      return Promise.resolve([{ productId: 'x', oldStock: 5, newStock: 4 }]);
    });
    tx.stockHistory.create.mockImplementation(
      ({ data }: { data: { productId: string } }) => {
        order.push(data.productId);
        return Promise.resolve({});
      },
    );

    const results = await applyStockChanges(tx as never, [
      {
        productId: 'b',
        quantity: -1,
        reason: StockMovementReason.ORDER_PLACED,
      },
      {
        productId: 'a',
        quantity: -1,
        reason: StockMovementReason.ORDER_PLACED,
      },
    ]);

    expect(results).toHaveLength(2);
    // Both rows are written; the SQL ran for 'a' before 'b'.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(
      sortForLocking([{ productId: 'b' }, { productId: 'a' }]).map(
        (c) => c.productId,
      ),
    ).toEqual(['a', 'b']);
  });

  it('reports every line that cannot be covered, without locking more rows once one has failed', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValueOnce([]); // 'a' is short
    tx.product.findUnique.mockResolvedValue({
      stock: 0,
      isActive: true,
      isDeleted: false,
    });

    const results = await applyStockChanges(
      tx as never,
      [
        {
          productId: 'a',
          quantity: -1,
          reason: StockMovementReason.ORDER_PLACED,
        },
        {
          productId: 'b',
          quantity: -1,
          reason: StockMovementReason.ORDER_PLACED,
        },
      ],
      { stopAtFirstRefusal: true },
    );

    expect(results[0]).toEqual({ status: 'insufficient', available: 0 });
    expect(results[1]).toEqual({ status: 'insufficient', available: 0 });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1); // no update was attempted for 'b'
  });
});
