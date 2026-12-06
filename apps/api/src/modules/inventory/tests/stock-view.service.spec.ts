import { NotFoundException } from '@nestjs/common';
import { StockViewService, variantLabel } from '../services/stock-view.service';

const product = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  name: 'Red Shoe',
  sku: 'SHOE-1',
  hasVariants: false,
  stock: 10,
  houseStock: 4,
  lowStockThreshold: 5,
  isActive: true,
  vendor: { id: 'v1', storeName: 'Shoe Store' },
  variants: [],
  ...over,
});

const build = () => {
  const prisma = {
    product: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn(),
    },
    stockHistory: { findMany: jest.fn().mockResolvedValue([]) },
    order: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return { prisma, service: new StockViewService(prisma as never) };
};

describe('StockViewService.list', () => {
  it('shows a product without variants as one row: total, at NUTS House, and the vendor’s part', async () => {
    const { prisma, service } = build();
    prisma.product.findMany.mockResolvedValue([product()]);
    prisma.product.count.mockResolvedValue(1);

    const result = await service.list({});

    expect(result.items).toEqual([
      expect.objectContaining({
        productId: 'p1',
        variantId: null,
        total: 10,
        atNutsHouse: 4,
        withVendor: 6,
        vendor: { id: 'v1', storeName: 'Shoe Store' },
      }),
    ]);
    expect(result).toMatchObject({ page: 1, limit: 25, totalProducts: 1 });
  });

  it('shows a product with variants as one row per variant, each with its own pools', async () => {
    const { prisma, service } = build();
    prisma.product.findMany.mockResolvedValue([
      product({
        hasVariants: true,
        stock: 0,
        houseStock: 0,
        variants: [
          {
            id: 'va',
            options: [{ name: 'Size', value: 'M' }],
            stock: 7,
            houseStock: 2,
          },
          {
            id: 'vb',
            options: [{ name: 'Size', value: 'L' }],
            stock: 3,
            houseStock: 3,
          },
        ],
      }),
    ]);

    const { items } = await service.list({});

    expect(
      items.map((r) => [
        r.variantId,
        r.variantLabel,
        r.total,
        r.atNutsHouse,
        r.withVendor,
      ]),
    ).toEqual([
      ['va', 'Size: M', 7, 2, 5],
      ['vb', 'Size: L', 3, 3, 0],
    ]);
  });

  it('limits a vendor to their own products, and searches by name or SKU', async () => {
    const { prisma, service } = build();

    await service.list({ search: ' shoe ' }, 'v1');

    const where = prisma.product.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ isDeleted: false, vendorId: 'v1' });
    expect(JSON.stringify(where.OR)).toContain('shoe');
    expect(JSON.stringify(where.OR)).toContain('sku');
  });

  it('keeps the page size within bounds', async () => {
    const { prisma, service } = build();
    await service.list({ page: 0, limit: 5000 });
    expect(prisma.product.findMany.mock.calls[0][0]).toMatchObject({
      skip: 0,
      take: 100,
    });
  });
});

describe('StockViewService.history', () => {
  it('lists the ledger lines newest first, with the order number and who made the change', async () => {
    const { prisma, service } = build();
    prisma.product.findFirst.mockResolvedValue({ id: 'p1' });
    prisma.stockHistory.findMany.mockResolvedValue([
      {
        id: 'l2',
        createdAt: new Date('2026-12-06T10:00:00Z'),
        reason: 'ORDER_PLACED',
        pool: 'NUTS_HOUSE',
        adjustment: -2,
        oldStockQuantity: 10,
        newStockQuantity: 8,
        orderId: 'o1',
        actorType: 'user',
        description: 'Stock deducted during checkout',
      },
      {
        id: 'l1',
        createdAt: new Date('2026-12-05T10:00:00Z'),
        reason: 'STOCK_IN',
        pool: 'NUTS_HOUSE',
        adjustment: 10,
        oldStockQuantity: 0,
        newStockQuantity: 10,
        orderId: null,
        actorType: 'admin',
        description: 'Stock counted in at NUTS House',
      },
    ]);
    prisma.order.findMany.mockResolvedValue([
      { id: 'o1', orderNumber: 'ORD-1042' },
    ]);

    const lines = await service.history({ productId: 'p1' });

    expect(prisma.stockHistory.findMany.mock.calls[0][0]).toMatchObject({
      where: { productId: 'p1', variantId: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    expect(lines[0]).toMatchObject({
      reason: 'ORDER_PLACED',
      pool: 'NUTS_HOUSE',
      adjustment: -2,
      oldStock: 10,
      newStock: 8,
      orderNumber: 'ORD-1042',
    });
    expect(lines[1]).toMatchObject({ orderNumber: null, actorType: 'admin' });
  });

  it('reads a variant’s own lines', async () => {
    const { prisma, service } = build();
    prisma.product.findFirst.mockResolvedValue({ id: 'p1' });
    await service.history({ productId: 'p1', variantId: 'va' });
    expect(prisma.stockHistory.findMany.mock.calls[0][0].where).toEqual({
      productId: 'p1',
      variantId: 'va',
    });
  });

  it('does not show a vendor another vendor’s product history', async () => {
    const { prisma, service } = build();
    prisma.product.findFirst.mockResolvedValue(null);

    await expect(
      service.history({ productId: 'p1' }, 'v2'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.product.findFirst.mock.calls[0][0].where).toEqual({
      id: 'p1',
      vendorId: 'v2',
    });
    expect(prisma.stockHistory.findMany).not.toHaveBeenCalled();
  });
});

describe('variantLabel', () => {
  it('reads both stored option formats and gives null when there are none', () => {
    expect(
      variantLabel([
        { name: 'Size', value: 'M' },
        { name: 'Color', value: 'Black' },
      ]),
    ).toBe('Size: M, Color: Black');
    expect(variantLabel({ Size: 'M' })).toBe('Size: M');
    expect(variantLabel([])).toBeNull();
    expect(variantLabel(null)).toBeNull();
  });
});
