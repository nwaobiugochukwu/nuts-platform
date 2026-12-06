import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { ProductVariantsService } from '../services/product-variants.service';
import { ProductsService } from '../services/products.service';

const types = (runner: FakeTransactionRunner) =>
  runner.published.map((e) => e.type);

const fullProduct = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  name: 'Premium Almonds',
  slug: 'premium-almonds',
  description: 'Crispy',
  price: 2500,
  stock: 100,
  lowStockThreshold: 5,
  sku: 'ALM-1',
  isActive: true,
  categoryId: 'cat-1',
  createdAt: new Date(),
  updatedAt: new Date(),
  isDeleted: false,
  deletedAt: null,
  hasVariants: false,
  variants: [],
  images: [],
  category: { id: 'cat-1', name: 'Nuts', slug: 'nuts' },
  vendor: {
    id: 'vendor-1',
    storeName: 'Best Nuts',
    storeSlug: 'best-nuts',
    storeLogoUrl: null,
  },
  vendorId: 'vendor-1',
  ...over,
});

describe('ProductsService publishes catalog facts in the same transaction', () => {
  let prisma: any;
  let tx: any;
  let runner: FakeTransactionRunner;
  let service: ProductsService;

  beforeEach(() => {
    tx = {
      product: {
        create: jest.fn().mockResolvedValue(fullProduct()),
        findUnique: jest.fn().mockResolvedValue(fullProduct()),
        findFirst: jest.fn(),
        update: jest.fn().mockResolvedValue(fullProduct()),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn(),
        delete: jest.fn().mockResolvedValue({}),
      },
      productVariant: { create: jest.fn().mockResolvedValue({}) },
      productImage: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'img-1' }, { id: 'img-2' }]),
        deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      stockHistory: {
        create: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn(),
      processedEvent: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    prisma = {
      product: {
        findFirst: jest.fn().mockResolvedValue(fullProduct()),
        findUnique: jest.fn().mockResolvedValue(fullProduct()),
        findMany: jest.fn().mockResolvedValue([]),
      },
      orderItem: { count: jest.fn().mockResolvedValue(0) },
    };
    runner = new FakeTransactionRunner(tx);
    runner.discardOnRollback = true;
    service = new ProductsService(
      prisma as never,
      runner as never,
      {
        del: jest.fn().mockResolvedValue(undefined),
        delByPattern: jest.fn().mockResolvedValue(undefined),
      } as never,
      { log: jest.fn() } as never,
      {
        resolveCategoryId: jest.fn().mockResolvedValue('cat-1'),
        invalidateLookup: jest.fn(),
      } as never,
    );
  });

  describe('create', () => {
    it('publishes product.created with the vendor, in the creating transaction', async () => {
      await service.create({
        name: 'Premium Almonds',
        categoryId: 'cat-1',
        vendorId: 'vendor-1',
      } as never);
      expect(runner.runs).toContain('product.create');
      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'product.created',
          aggregate: { type: 'product', id: 'p1' },
          payload: {
            productId: 'p1',
            vendorId: 'vendor-1',
            slugs: ['premium-almonds'],
            vendorStoreSlug: 'best-nuts',
          },
        }),
      ]);
    });

    it('a vendor-created product is attributed to the vendor', async () => {
      tx.product.create.mockResolvedValue(fullProduct());
      await service.createForVendor('vendor-1', {
        name: 'Premium Almonds',
        categoryId: 'cat-1',
      } as never);
      expect(runner.published[0].actor).toEqual({
        type: 'vendor',
        id: 'vendor-1',
      });
    });

    it('creates a product at zero and records its opening stock as a ledger line', async () => {
      tx.product.create.mockResolvedValue(fullProduct({ stock: 0 }));
      tx.$queryRaw.mockResolvedValue([
        { productId: 'p1', oldStock: 0, newStock: 25 },
      ]);

      await service.create({
        name: 'Premium Almonds',
        categoryId: 'cat-1',
        vendorId: 'vendor-1',
        stock: 25,
      } as never);

      expect(tx.product.create.mock.calls[0][0].data.stock).toBe(0);
      expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
        productId: 'p1',
        variantId: null,
        adjustment: 25,
        reason: 'PRODUCT_CREATED',
        actorType: 'admin',
      });
    });

    it('a vendor-created product records its opening stock as the vendor’s', async () => {
      tx.product.create.mockResolvedValue(fullProduct({ stock: 0 }));
      tx.$queryRaw.mockResolvedValue([
        { productId: 'p1', oldStock: 0, newStock: 8 },
      ]);

      await service.createForVendor('vendor-1', {
        name: 'Premium Almonds',
        categoryId: 'cat-1',
        stock: 8,
      } as never);

      expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
        reason: 'PRODUCT_CREATED',
        actorType: 'vendor',
        createdBy: 'vendor-1',
      });
    });

    it('records no stock line for a product created with none', async () => {
      tx.product.create.mockResolvedValue(fullProduct({ stock: 0 }));
      await service.create({
        name: 'Premium Almonds',
        categoryId: 'cat-1',
        vendorId: 'vendor-1',
      } as never);
      expect(tx.stockHistory.create).not.toHaveBeenCalled();
    });

    it('publishes nothing when the insert fails', async () => {
      tx.product.create.mockRejectedValue(new Error('boom'));
      await expect(
        service.create({
          name: 'x',
          categoryId: 'cat-1',
          vendorId: 'vendor-1',
        } as never),
      ).rejects.toBeDefined();
      expect(runner.published).toEqual([]);
    });

    it('creates the initial variants in the same transaction, skipping duplicate option sets', async () => {
      const variant = {
        options: [{ name: 'Size', value: 'L' }],
        stock: 3,
      };
      tx.productVariant.create.mockResolvedValue({ id: 'v-new' });
      tx.$queryRaw.mockResolvedValue([
        { productId: 'p1', oldStock: 0, newStock: 3 },
      ]);
      await service.create({
        name: 'Tee',
        categoryId: 'cat-1',
        vendorId: 'vendor-1',
        hasVariants: true,
        variants: [variant, variant],
      } as never);
      expect(tx.productVariant.create).toHaveBeenCalledTimes(1);
      // The opening stock is a ledger line naming the variant, not a number written to the row.
      expect(tx.stockHistory.create).toHaveBeenCalledTimes(1);
      expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
        variantId: 'v-new',
        adjustment: 3,
        reason: 'PRODUCT_CREATED',
      });
    });
  });

  describe('update', () => {
    it('a product that becomes a variant product gives up its own stock through the ledger, not by overwriting it', async () => {
      prisma.product.findFirst.mockResolvedValue(
        fullProduct({ hasVariants: false, stock: 12 }),
      );
      // The row is locked and read (12), then taken to zero.
      tx.$queryRaw
        .mockResolvedValueOnce([{ stock: 12, houseStock: 0 }])
        .mockResolvedValueOnce([
          { productId: 'p1', oldStock: 12, newStock: 0 },
        ]);

      await service.update('p1', { hasVariants: true } as never);

      expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
        productId: 'p1',
        adjustment: -12,
        reason: 'COUNT_CORRECTION',
      });
      expect(tx.product.update.mock.calls[0][0].data).not.toHaveProperty(
        'stock',
      );
    });

    it('leaves the stock alone when an update does not change whether it has variants', async () => {
      await service.update('p1', { description: 'New' });
      expect(tx.stockHistory.create).not.toHaveBeenCalled();
      expect(tx.product.update.mock.calls[0][0].data).not.toHaveProperty(
        'stock',
      );
    });

    it('publishes product.updated only when nothing special changed', async () => {
      await service.update('p1', { description: 'New' });
      expect(types(runner)).toEqual(['product.updated']);
    });

    it('publishes product.price_changed with decimal strings when the price changed', async () => {
      await service.update('p1', { price: 2000 });
      expect(types(runner)).toEqual([
        'product.updated',
        'product.price_changed',
      ]);
      expect(runner.published[1].payload).toEqual({
        productId: 'p1',
        oldPrice: '2500',
        newPrice: '2000',
      });
    });

    it('publishes no price change when the price is the same', async () => {
      await service.update('p1', { price: 2500 });
      expect(types(runner)).toEqual(['product.updated']);
    });

    it('publishes unpublished / published when isActive flips', async () => {
      await service.update('p1', { isActive: false });
      expect(types(runner)).toEqual(['product.updated', 'product.unpublished']);

      runner.published.length = 0;
      prisma.product.findFirst.mockResolvedValue(
        fullProduct({ isActive: false }),
      );
      await service.update('p1', { isActive: true });
      expect(types(runner)).toEqual(['product.updated', 'product.published']);
    });

    it('publishes image.deleted for every image it replaces', async () => {
      await service.update('p1', { imageUrls: ['https://x/a.jpg'] });
      const deleted = runner.published.filter(
        (e) => e.type === 'image.deleted',
      );
      expect(deleted.map((e) => e.payload)).toEqual([
        { imageId: 'img-1', productId: 'p1' },
        { imageId: 'img-2', productId: 'p1' },
      ]);
      expect(tx.productImage.deleteMany).toHaveBeenCalled();
    });

    it('publishes stock facts when the update changes stock', async () => {
      tx.product.update.mockResolvedValue(fullProduct({ stock: 3 }));
      prisma.product.findFirst.mockResolvedValue(fullProduct({ stock: 50 }));
      await service.update('p1', { stock: 3 });
      expect(types(runner)).toEqual([
        'product.updated',
        'stock.adjusted',
        'product.low_stock_detected',
      ]);
    });

    it('publishes nothing when the update fails', async () => {
      tx.product.update.mockRejectedValue(new Error('boom'));
      await expect(service.update('p1', { price: 1 })).rejects.toBeDefined();
      expect(runner.published).toEqual([]);
    });
  });

  describe('status and removal', () => {
    it('deactivate publishes product.unpublished, and nothing when already inactive', async () => {
      prisma.product.findFirst.mockResolvedValue(fullProduct());
      await service.deactivate('p1');
      expect(types(runner)).toEqual(['product.unpublished']);

      runner.published.length = 0;
      prisma.product.findFirst.mockResolvedValue(
        fullProduct({ isActive: false }),
      );
      await service.deactivate('p1');
      expect(runner.published).toEqual([]);
    });

    it('deactivate publishes nothing when a concurrent change got there first', async () => {
      tx.product.updateMany.mockResolvedValue({ count: 0 });
      await service.deactivate('p1');
      expect(runner.published).toEqual([]);
    });

    it('reactivate publishes product.published', async () => {
      prisma.product.findUnique.mockResolvedValue(fullProduct());
      tx.product.update.mockResolvedValue(fullProduct());
      await service.reactivate('p1');
      expect(types(runner)).toEqual(['product.published']);
    });

    it('permanentRemove publishes product.deleted with the delete', async () => {
      await service.permanentRemove('p1');
      expect(runner.published).toEqual([
        expect.objectContaining({
          type: 'product.deleted',
          payload: {
            productId: 'p1',
            vendorId: 'vendor-1',
            slugs: ['premium-almonds'],
          },
        }),
      ]);
    });

    it('permanentRemove publishes nothing when the delete is refused', async () => {
      tx.product.delete.mockRejectedValue(new Error('fk'));
      await expect(service.permanentRemove('p1')).rejects.toBeDefined();
      expect(runner.published).toEqual([]);
    });

    it('restore publishes product.published', async () => {
      prisma.product.findUnique.mockResolvedValue(
        fullProduct({ isDeleted: true }),
      );
      tx.product.update.mockResolvedValue(fullProduct());
      await service.restore('p1', 'admin-1');
      expect(runner.published[0]).toEqual(
        expect.objectContaining({
          type: 'product.published',
          actor: { type: 'admin', id: 'admin-1' },
        }),
      );
    });
  });

  describe('updateStock: the single low-stock rule', () => {
    const adjust = async (
      oldStock: number,
      quantity: number,
      threshold?: number,
    ) => {
      tx.product.findFirst.mockResolvedValue({
        id: 'p1',
        slug: 'shoe',
        stock: oldStock,
        hasVariants: false,
        lowStockThreshold: threshold,
        vendor: { storeSlug: 'shop' },
      });
      tx.product.findUniqueOrThrow.mockResolvedValue({
        id: 'p1',
        slug: 'shoe',
        stock: oldStock + quantity,
        updatedAt: new Date(),
      });
      tx.$queryRaw.mockResolvedValue([
        { productId: 'p1', oldStock, newStock: oldStock + quantity },
      ]);
      await service.updateStock('p1', quantity, 'admin-1', 'Recount');
    };

    it('always publishes stock.adjusted with old and new stock, the reason and the actor', async () => {
      await adjust(100, -1);
      expect(runner.published[0]).toEqual(
        expect.objectContaining({
          type: 'stock.adjusted',
          actor: { type: 'user', id: 'admin-1' },
          payload: {
            productId: 'p1',
            oldStock: 100,
            newStock: 99,
            reason: 'Recount',
            slug: 'shoe',
            vendorStoreSlug: 'shop',
          },
        }),
      );
      expect(runner.runs).toContain('product.update-stock');
    });

    it.each([
      // [old, change, threshold, expected events after stock.adjusted]
      [10, -4, undefined, []], // 6: above the default threshold of 5
      [10, -5, undefined, ['product.low_stock_detected']], // 5: inclusive
      [6, -1, undefined, ['product.low_stock_detected']],
      [2, -1, undefined, ['product.low_stock_detected']],
      [1, -1, undefined, ['product.out_of_stock']], // 0
      [0, 1, undefined, ['product.restocked']],
      [0, 10, undefined, ['product.restocked']], // restocked wins over low: it is back
      [3, 1, undefined, []], // low but rising: no new alert
      [20, -10, 10, ['product.low_stock_detected']], // own threshold, inclusive
      [20, -9, 10, []], // 11
    ])(
      'stock %i changed by %i (threshold %s)',
      async (oldStock, change, threshold, expected) => {
        await adjust(oldStock, change, threshold);
        expect(types(runner).slice(1)).toEqual(expected);
      },
    );

    it('carries the stock figure on low stock, and nothing else', async () => {
      await adjust(10, -6);
      expect(runner.published[1].payload).toEqual({
        productId: 'p1',
        currentStock: 4,
      });
    });

    it('publishes nothing at all when the adjustment is rolled back', async () => {
      tx.stockHistory.create.mockRejectedValue(new Error('boom'));
      await expect(adjust(10, -6)).rejects.toBeDefined();
      expect(runner.published).toEqual([]);
    });

    it('publishes nothing for a replayed request id', async () => {
      tx.processedEvent.createMany.mockResolvedValue({ count: 0 });
      tx.product.findFirst.mockResolvedValue({
        id: 'p1',
        slug: 's',
        stock: 5,
        hasVariants: false,
        vendor: null,
      });
      tx.product.findUniqueOrThrow.mockResolvedValue({
        id: 'p1',
        slug: 's',
        stock: 5,
        updatedAt: new Date(),
      });
      await service.updateStock('p1', 1, 'a', undefined, 'req-1');
      expect(runner.published).toEqual([]);
    });
  });
});

describe('ProductVariantsService publishes variant and stock facts in the same transaction', () => {
  let prisma: any;
  let tx: any;
  let runner: FakeTransactionRunner;
  let service: ProductVariantsService;

  const product = {
    id: 'p1',
    name: 'Tee',
    slug: 'tee',
    images: [],
    hasVariants: true,
    lowStockThreshold: 5,
    isDeleted: false,
  };

  beforeEach(() => {
    tx = {
      productVariant: {
        create: jest.fn().mockResolvedValue({
          id: 'v1',
          productId: 'p1',
          options: [],
          stock: 3,
          images: [],
        }),
        update: jest.fn().mockResolvedValue({
          id: 'v1',
          productId: 'p1',
          options: [],
          stock: 3,
          images: [],
          product,
        }),
        delete: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn(),
      },
      stockHistory: {
        create: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn(),
      processedEvent: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    prisma = {
      product: { findFirst: jest.fn().mockResolvedValue(product) },
      productVariant: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'v1',
          productId: 'p1',
          isActive: true,
          stock: 4,
          options: [{ name: 'Size', value: 'L' }],
          product,
        }),
        findUnique: jest.fn().mockResolvedValue({ id: 'v1', productId: 'p1' }),
      },
      orderItem: { count: jest.fn().mockResolvedValue(0) },
    };
    runner = new FakeTransactionRunner(tx);
    runner.discardOnRollback = true;
    service = new ProductVariantsService(
      prisma as never,
      runner as never,
      {
        del: jest.fn().mockResolvedValue(undefined),
        delByPattern: jest.fn().mockResolvedValue(undefined),
        buildKey: jest.fn((...p: string[]) => p.join(':')),
        invalidateProductCache: jest.fn().mockResolvedValue(undefined),
      } as never,
    );
  });

  it('createVariant publishes product.variant_added', async () => {
    tx.$queryRaw.mockResolvedValue([
      { productId: 'p1', oldStock: 0, newStock: 3 },
    ]);
    await service.createVariant('p1', {
      options: [{ name: 'Size', value: 'L' }],
      stock: 3,
    });
    expect(runner.published).toEqual([
      expect.objectContaining({
        type: 'product.variant_added',
        payload: { productId: 'p1', variantId: 'v1' },
      }),
    ]);
    expect(tx.stockHistory.create.mock.calls[0][0].data).toMatchObject({
      variantId: 'v1',
      adjustment: 3,
      reason: 'PRODUCT_CREATED',
    });
  });

  it('createVariant publishes nothing when the insert fails', async () => {
    tx.productVariant.create.mockRejectedValue(new Error('boom'));
    await expect(
      service.createVariant('p1', {
        options: [{ name: 'Size', value: 'L' }],
        stock: 3,
      }),
    ).rejects.toBeDefined();
    expect(runner.published).toEqual([]);
  });

  it('updateVariant publishes product.variant_changed', async () => {
    await service.updateVariant('v1', { images: ['a'] });
    expect(types(runner)).toContain('product.variant_changed');
  });

  it('softDeleteVariant and permanentRemove publish product.variant_removed', async () => {
    await service.softDeleteVariant('v1');
    await service.permanentRemove('v1');
    expect(types(runner)).toEqual([
      'product.variant_removed',
      'product.variant_removed',
    ]);
  });

  it('deactivate and reactivate publish product.variant_changed', async () => {
    await service.deactivate('v1');
    await service.reactivate('v1');
    expect(types(runner)).toEqual([
      'product.variant_changed',
      'product.variant_changed',
    ]);
  });

  describe('updateStock', () => {
    const adjust = async (oldStock: number, quantity: number) => {
      prisma.productVariant.findFirst.mockResolvedValue({
        id: 'v1',
        productId: 'p1',
        isActive: true,
        stock: oldStock,
        product: { lowStockThreshold: 5, isDeleted: false },
      });
      tx.productVariant.findUniqueOrThrow.mockResolvedValue({
        id: 'v1',
        productId: 'p1',
        stock: oldStock + quantity,
        isActive: true,
        updatedAt: new Date(),
      });
      tx.$queryRaw.mockResolvedValue([
        { productId: 'p1', oldStock, newStock: oldStock + quantity },
      ]);
      await service.updateStock('v1', { quantity }, 'vendor-1');
    };

    it.each([
      [10, -4, []],
      [10, -5, ['product.low_stock_detected']],
      [1, -1, ['product.out_of_stock']],
      [0, 2, ['product.restocked']],
    ])('stock %i changed by %i', async (oldStock, change, expected) => {
      await adjust(oldStock, change);
      expect(types(runner)).toEqual(['stock.adjusted', ...expected]);
    });

    it('carries the variant id on every stock fact', async () => {
      await adjust(10, -6);
      for (const event of runner.published) {
        expect((event.payload as { variantId?: string }).variantId).toBe('v1');
      }
      expect(runner.published[1].payload).toEqual({
        productId: 'p1',
        variantId: 'v1',
        currentStock: 4,
      });
    });

    it('publishes nothing when the adjustment is rolled back', async () => {
      tx.stockHistory.create.mockRejectedValue(new Error('boom'));
      await expect(adjust(10, -6)).rejects.toBeDefined();
      expect(runner.published).toEqual([]);
    });
  });
});
