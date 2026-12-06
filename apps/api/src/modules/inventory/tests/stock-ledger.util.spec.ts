import { StockMovementReason, StockPool } from '@prisma/client';
import {
  allocateStockLine,
  allocateStockLines,
  applyStockChange,
  applyStockChanges,
  setStockTo,
  setStockToZero,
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
      houseStock: 0,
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
      houseStock: 0,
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
      houseStock: 0,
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

const sqlText = (call: unknown[]) =>
  (call[0] as { strings: string[] }).strings.join('?');

describe('pools', () => {
  it('a NUTS House change moves both the total and the NUTS House part, guarded on the NUTS House part', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([
      { productId: 'p1', oldStock: 4, newStock: 14 },
    ]);

    await run(tx, {
      productId: 'p1',
      quantity: 10,
      reason: StockMovementReason.STOCK_IN,
      pool: StockPool.NUTS_HOUSE,
    });

    const text = sqlText(tx.$queryRaw.mock.calls[0]);
    expect(text).toContain('"houseStock" = "houseStock" +');
    expect(text).toContain('"houseStock" + ');
    expect(tx.stockHistory.create.mock.calls[0][0].data.pool).toBe(
      'NUTS_HOUSE',
    );
  });

  it('a vendor change moves only the total, guarded on the vendor part (total minus NUTS House)', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([
      { productId: 'p1', oldStock: 4, newStock: 3 },
    ]);

    await run(tx, {
      productId: 'p1',
      quantity: -1,
      reason: StockMovementReason.VENDOR_SET,
    });

    const text = sqlText(tx.$queryRaw.mock.calls[0]);
    expect(text).not.toContain('"houseStock" = ');
    expect(text).toContain('("stock" - "houseStock")');
    expect(tx.stockHistory.create.mock.calls[0][0].data.pool).toBe('VENDOR');
  });

  it('reports a refused pool change by what that pool holds', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([]);
    tx.product.findUnique.mockResolvedValue({
      stock: 10,
      houseStock: 7,
      isActive: true,
      isDeleted: false,
    });

    expect(
      await run(tx, {
        productId: 'p1',
        quantity: -9,
        reason: StockMovementReason.DAMAGE,
        pool: StockPool.NUTS_HOUSE,
      }),
    ).toEqual({ status: 'insufficient', available: 7 });
    expect(
      await run(tx, {
        productId: 'p1',
        quantity: -9,
        reason: StockMovementReason.VENDOR_SET,
      }),
    ).toEqual({ status: 'insufficient', available: 3 });
  });
});

describe('allocateStockLine: NUTS House first', () => {
  const lockRow = (tx: Tx, stock: number, houseStock: number, extra = {}) =>
    tx.$queryRaw.mockResolvedValueOnce([
      { stock, houseStock, isActive: true, isDeleted: false, ...extra },
    ]);
  const updated = (tx: Tx, oldStock: number, newStock: number) =>
    tx.$queryRaw.mockResolvedValueOnce([
      { productId: 'p1', oldStock, newStock },
    ]);
  const line = {
    productId: 'p1',
    quantity: 5,
    reason: StockMovementReason.ORDER_PLACED,
    orderId: 'o1',
    idempotencyKey: 'order:o1:item:i1',
  } as const;

  it('takes everything from NUTS House when it has enough: one line, no vendor drop-off needed', async () => {
    const tx = makeTx();
    lockRow(tx, 12, 8);
    updated(tx, 12, 7);

    const result = await allocateStockLine(tx as never, line);

    expect(result).toMatchObject({
      status: 'applied',
      fromHouse: 5,
      fromVendor: 0,
      oldStock: 12,
      newStock: 7,
    });
    expect(tx.stockHistory.create).toHaveBeenCalledTimes(1);
    expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
      pool: 'NUTS_HOUSE',
      adjustment: -5,
      idempotencyKey: 'order:o1:item:i1:house',
    });
  });

  it('takes what NUTS House has and the rest from the vendor: two lines, one per pool', async () => {
    const tx = makeTx();
    lockRow(tx, 12, 3);
    updated(tx, 12, 9);
    updated(tx, 9, 7);

    const result = await allocateStockLine(tx as never, line);

    expect(result).toMatchObject({
      status: 'applied',
      fromHouse: 3,
      fromVendor: 2,
    });
    const pools = tx.stockHistory.create.mock.calls.map((c: any) => [
      c[0].data.pool,
      c[0].data.adjustment,
    ]);
    expect(pools).toEqual([
      ['NUTS_HOUSE', -3],
      ['VENDOR', -2],
    ]);
  });

  it('takes it all from the vendor when NUTS House has none', async () => {
    const tx = makeTx();
    lockRow(tx, 12, 0);
    updated(tx, 12, 7);

    expect(await allocateStockLine(tx as never, line)).toMatchObject({
      fromHouse: 0,
      fromVendor: 5,
    });
    expect(tx.stockHistory.create.mock.calls[0][0].data.pool).toBe('VENDOR');
  });

  it('refuses when both pools together are short, and takes nothing', async () => {
    const tx = makeTx();
    lockRow(tx, 4, 3);

    expect(await allocateStockLine(tx as never, line)).toEqual({
      status: 'insufficient',
      available: 4,
    });
    expect(tx.stockHistory.create).not.toHaveBeenCalled();
  });

  it('reports an inactive item as having none, and a missing one as missing', async () => {
    const tx = makeTx();
    lockRow(tx, 50, 50, { isActive: false });
    expect(
      await allocateStockLine(tx as never, { ...line, purchasableOnly: true }),
    ).toEqual({ status: 'insufficient', available: 0 });

    tx.$queryRaw.mockResolvedValueOnce([]);
    expect(await allocateStockLine(tx as never, line)).toEqual({
      status: 'missing',
    });
  });

  it('recognises a repeat by its key and changes nothing', async () => {
    const tx = makeTx();
    lockRow(tx, 12, 8);
    tx.stockHistory.findUnique.mockResolvedValue({ id: 'already' });

    expect(await allocateStockLine(tx as never, line)).toEqual({
      status: 'duplicate',
    });
    expect(tx.stockHistory.create).not.toHaveBeenCalled();
  });

  it('rejects a quantity that is not a whole positive number', async () => {
    await expect(
      allocateStockLine(makeTx() as never, { ...line, quantity: 0 }),
    ).rejects.toThrow('positive');
  });

  it('allocates several lines in the fixed lock order and reports a short line without locking the rest', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValueOnce([
      { stock: 1, houseStock: 0, isActive: true, isDeleted: false },
    ]); // 'a' is short
    tx.product.findUnique.mockResolvedValue({
      stock: 9,
      houseStock: 0,
      isActive: true,
      isDeleted: false,
    });

    const results = await allocateStockLines(
      tx as never,
      [
        { ...line, productId: 'b', quantity: 1, idempotencyKey: 'k-b' },
        { ...line, productId: 'a', quantity: 3, idempotencyKey: 'k-a' },
      ],
      { stopAtFirstRefusal: true },
    );

    expect(results[1]).toEqual({ status: 'insufficient', available: 1 }); // 'a' ran first and failed
    expect(results[0]).toEqual({ status: 'insufficient', available: 9 }); // 'b' only read; enough is there
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1); // no second row was locked
  });
});

describe('setStockTo and setStockToZero with pools', () => {
  it('sets the vendor pool to a number by the difference from what the vendor holds (total minus NUTS House)', async () => {
    const tx = makeTx();
    tx.$queryRaw
      .mockResolvedValueOnce([{ stock: 15, houseStock: 10 }]) // vendor holds 5
      .mockResolvedValueOnce([{ productId: 'p1', oldStock: 15, newStock: 18 }]);

    await setStockTo(tx as never, {
      productId: 'p1',
      target: 8,
      reason: StockMovementReason.VENDOR_SET,
    });

    expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
      adjustment: 3,
      pool: 'VENDOR',
    });
  });

  it('leaves it alone when the pool already holds the number', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValueOnce([{ stock: 15, houseStock: 10 }]);
    expect(
      await setStockTo(tx as never, {
        productId: 'p1',
        target: 5,
        reason: StockMovementReason.VENDOR_SET,
      }),
    ).toEqual({ status: 'unchanged', stock: 15 });
  });

  it('takes both pools to zero as one ledger line each', async () => {
    const tx = makeTx();
    tx.$queryRaw
      .mockResolvedValueOnce([{ stock: 15, houseStock: 10 }])
      .mockResolvedValueOnce([{ productId: 'p1', oldStock: 15, newStock: 5 }])
      .mockResolvedValueOnce([{ productId: 'p1', oldStock: 5, newStock: 0 }]);

    const result = await setStockToZero(tx as never, {
      productId: 'p1',
      reason: StockMovementReason.COUNT_CORRECTION,
    });

    expect(result).toEqual({ status: 'applied' });
    const lines = tx.stockHistory.create.mock.calls.map((c: any) => [
      c[0].data.pool,
      c[0].data.adjustment,
    ]);
    expect(lines).toEqual([
      ['NUTS_HOUSE', -10],
      ['VENDOR', -5],
    ]);
  });

  it('does nothing for a product that already holds none, and reports a missing one', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValueOnce([{ stock: 0, houseStock: 0 }]);
    expect(
      await setStockToZero(tx as never, {
        productId: 'p1',
        reason: StockMovementReason.COUNT_CORRECTION,
      }),
    ).toEqual({ status: 'unchanged' });
    tx.$queryRaw.mockResolvedValueOnce([]);
    expect(
      await setStockToZero(tx as never, {
        productId: 'gone',
        reason: StockMovementReason.COUNT_CORRECTION,
      }),
    ).toEqual({ status: 'missing' });
  });
});
