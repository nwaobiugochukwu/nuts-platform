import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { CacheService } from '@api/infrastructure/cache/cache.service';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { ProductVariantsService } from '../services/product-variants.service';

const mockPrisma = {
  productVariant: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    delete: jest.fn(),
  },
  orderItem: {
    count: jest.fn(),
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

const restrictViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Foreign key constraint failed', {
    code: 'P2003',
    clientVersion: '7.0.0',
  });

describe('ProductVariantsService: permanent removal', () => {
  let service: ProductVariantsService;
  const variant = { id: 'var-1', productId: 'prod-1' };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.productVariant.findUnique.mockResolvedValue(variant);
    mockPrisma.productVariant.findFirst.mockResolvedValue(variant);
    mockPrisma.productVariant.delete.mockResolvedValue(variant);
    mockPrisma.orderItem.count.mockResolvedValue(0);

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

    service = module.get(ProductVariantsService);
  });

  describe.each([
    [
      'permanentRemove (admin)',
      (s: ProductVariantsService) => s.permanentRemove('var-1'),
    ],
    [
      'permanentRemoveForVendor',
      (s: ProductVariantsService) =>
        s.permanentRemoveForVendor('vendor-1', 'var-1'),
    ],
  ])('%s', (_name, run) => {
    it('deletes a variant that was never ordered', async () => {
      await run(service);

      expect(mockPrisma.orderItem.count).toHaveBeenCalledWith({
        where: { variantId: 'var-1' },
      });
      expect(mockPrisma.productVariant.delete).toHaveBeenCalledWith({
        where: { id: 'var-1' },
      });
      // The cache is cleared by the cache-invalidation consumer, from product.variant_removed.
      expect(mockCacheService.del).not.toHaveBeenCalled();
      expect(mockCacheService.invalidateProductCache).not.toHaveBeenCalled();
    });

    it('refuses a variant that appears in orders, and points to the soft delete', async () => {
      mockPrisma.orderItem.count.mockResolvedValue(2);

      const attempt = run(service);

      await expect(attempt).rejects.toThrow(ConflictException);
      await expect(attempt).rejects.toThrow(/2 order line\(s\).*Archive it/);
      expect(mockPrisma.productVariant.delete).not.toHaveBeenCalled();
    });

    it('reports an order placed during the delete as a conflict', async () => {
      mockPrisma.productVariant.delete.mockRejectedValue(restrictViolation());

      await expect(run(service)).rejects.toThrow(ConflictException);
    });

    it('refuses a variant that does not exist', async () => {
      mockPrisma.productVariant.findUnique.mockResolvedValue(null);
      mockPrisma.productVariant.findFirst.mockResolvedValue(null);

      await expect(run(service)).rejects.toThrow(NotFoundException);
      expect(mockPrisma.productVariant.delete).not.toHaveBeenCalled();
    });
  });
});
