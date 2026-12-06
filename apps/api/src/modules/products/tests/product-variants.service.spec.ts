import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { CacheService } from '@api/infrastructure/cache/cache.service';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { ProductVariantsService } from '../services/product-variants.service';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';

const mockPrisma = {
  product: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
  },
  productVariant: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    updateMany: jest.fn(),
  },
  // The stock ledger: guarded updates and one ledger line per change.
  $executeRaw: jest.fn().mockResolvedValue(1),
  $queryRaw: jest.fn(),
  stockHistory: {
    create: jest.fn(),
    findUnique: jest.fn().mockResolvedValue(null),
  },
};

const mockCacheService = {
  get: jest.fn(),
  set: jest.fn(),
  del: jest.fn().mockResolvedValue(undefined),
  delByPattern: jest.fn().mockResolvedValue(undefined),
  buildKey: jest.fn(
    (prefix: string, ...parts: string[]) => `${prefix}:${parts.join(':')}`,
  ),
  invalidateProductCache: jest.fn().mockResolvedValue(undefined),
};

describe('ProductVariantsService', () => {
  let service: ProductVariantsService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductVariantsService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: TransactionRunnerService,
          useValue: new FakeTransactionRunner(mockPrisma),
        },
        { provide: CacheService, useValue: mockCacheService },
      ],
    }).compile();

    service = module.get<ProductVariantsService>(ProductVariantsService);
  });

  const mockProduct = {
    id: 'prod-456',
    name: 'Premium Cashews',
    slug: 'premium-cashews',
    description: 'Premium roasted cashews',
    price: 12000,
    stock: 150,
    sku: 'NUTS-001',
    hasVariants: true,
    isActive: true,
    isDeleted: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    vendor: {
      id: 'vendor-123',
      storeName: 'Best Nuts',
    },
    category: {
      id: 'cat-789',
      name: 'Nuts',
      slug: 'nuts',
    },
    images: [{ url: 'https://example.com/image.jpg' }],
  };

  const mockVariant = {
    id: 'variant-123',
    productId: 'prod-456',
    options: [{ name: 'Size', value: 'Large' }],
    stock: 10,
    images: [],
    isActive: true,
    isDeleted: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    product: mockProduct,
  };

  describe('create', () => {
    it('should create and return a product variant', async () => {
      mockPrisma.product.findFirst.mockResolvedValue(mockProduct);
      mockPrisma.productVariant.findMany.mockResolvedValue([]);
      mockPrisma.productVariant.create.mockResolvedValue({ ...mockVariant });
      mockPrisma.$queryRaw.mockResolvedValue([
        { productId: 'prod-456', oldStock: 0, newStock: 10 },
      ]);

      const result = await service.create('prod-456', {
        options: [{ name: 'Size', value: 'Large' }],
        stock: 10,
        images: [],
      });

      expect(result.id).toBe('variant-123');
      // The variant starts at zero; its opening stock is a ledger line.
      expect(mockPrisma.productVariant.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            productId: 'prod-456',
            stock: 0,
          }) as unknown,
        }),
      );
      expect(
        mockPrisma.stockHistory.create.mock.calls[0][0].data,
      ).toMatchObject({
        variantId: 'variant-123',
        adjustment: 10,
        reason: 'PRODUCT_CREATED',
        actorType: 'admin',
      });
      expect(result.stock).toBe(10);
      // The cache is cleared by the cache-invalidation consumer, from product.variant_added.
      expect(mockCacheService.del).not.toHaveBeenCalled();
      expect(mockCacheService.invalidateProductCache).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if product does not exist', async () => {
      mockPrisma.product.findFirst.mockResolvedValue(null);

      await expect(
        service.create('missing-prod', {
          options: [],
          stock: 10,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('findAll', () => {
    it('should return all variants for a product', async () => {
      mockPrisma.product.findFirst.mockResolvedValue(mockProduct);
      mockPrisma.productVariant.findMany.mockResolvedValue([mockVariant]);

      const result = await service.findAll('prod-456');

      expect(result.variants).toHaveLength(1);
      expect(result.variants[0].id).toBe('variant-123');
    });

    it('should throw NotFoundException for missing product', async () => {
      mockPrisma.product.findFirst.mockResolvedValue(null);

      await expect(service.findAll('missing-prod')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('createForVendor', () => {
    it('should create a variant when the vendor owns the product', async () => {
      mockPrisma.product.findFirst.mockResolvedValue(mockProduct);
      mockPrisma.productVariant.findMany.mockResolvedValue([]);
      mockPrisma.productVariant.create.mockResolvedValue({ ...mockVariant });
      mockPrisma.$queryRaw.mockResolvedValue([
        { productId: 'prod-456', oldStock: 0, newStock: 10 },
      ]);

      const result = await service.createForVendor('vendor-123', 'prod-456', {
        options: [{ name: 'Size', value: 'Large' }],
        stock: 10,
      });

      expect(result.id).toBe('variant-123');
      expect(
        mockPrisma.stockHistory.create.mock.calls[0][0].data,
      ).toMatchObject({
        reason: 'PRODUCT_CREATED',
        actorType: 'vendor',
        createdBy: 'vendor-123',
      });
    });

    it('should throw NotFoundException when vendor does not own product', async () => {
      mockPrisma.product.findFirst.mockResolvedValue(null);

      await expect(
        service.createForVendor('vendor-123', 'prod-456', {
          options: [{ name: 'Size', value: 'Large' }],
          stock: 10,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    it('should update and return the variant', async () => {
      mockPrisma.productVariant.findFirst.mockResolvedValue(mockVariant);
      mockPrisma.productVariant.findMany.mockResolvedValue([]);
      mockPrisma.productVariant.update.mockResolvedValue({
        ...mockVariant,
      });
      // The row is locked and read (10), then the difference is applied.
      mockPrisma.$queryRaw
        .mockResolvedValueOnce([{ stock: 10, houseStock: 0 }])
        .mockResolvedValueOnce([
          { productId: 'prod-456', oldStock: 10, newStock: 20 },
        ]);

      const result = await service.update('variant-123', { stock: 20 });

      expect(result.stock).toBe(20);
      // An exact stock value is never written to the row; it is one ledger line for the difference.
      const written = mockPrisma.productVariant.update.mock.calls[0][0] as {
        where: unknown;
        data: Record<string, unknown>;
      };
      expect(written.where).toEqual({ id: 'variant-123' });
      expect(written.data).not.toHaveProperty('stock');
      expect(
        mockPrisma.stockHistory.create.mock.calls[0][0].data,
      ).toMatchObject({
        variantId: 'variant-123',
        adjustment: 10,
        oldStockQuantity: 10,
        newStockQuantity: 20,
        reason: 'ADMIN_ADJUSTMENT',
      });
    });
  });
});
