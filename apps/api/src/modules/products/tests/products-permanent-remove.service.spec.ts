import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { CacheService } from '@api/infrastructure/cache/cache.service';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { AuditLogService } from '@api/modules/audit/services/audit-log.service';
import { CategoriesService } from '../../categories/services/categories.service';
import { ProductCategoryResolverService } from '../services/product-category-resolver.service';
import { ProductsService } from '../services/products.service';

const mockCacheService = {
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn(),
  del: jest.fn().mockResolvedValue(undefined),
  delByPattern: jest.fn().mockResolvedValue(undefined),
  wrap: jest.fn(),
  invalidate: jest.fn(),
  invalidateByPattern: jest.fn(),
  invalidateMany: jest.fn(),
};

const mockPrisma = {
  product: {
    findUnique: jest.fn(),
    delete: jest.fn(),
  },
  orderItem: {
    count: jest.fn(),
  },
  $transaction: jest.fn(),
};

const restrictViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Foreign key constraint failed', {
    code: 'P2003',
    clientVersion: '7.0.0',
  });

describe('ProductsService: permanentRemove', () => {
  let service: ProductsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.product.findUnique.mockResolvedValue({
      id: 'prod-1',
      name: 'Premium Almonds',
      sku: 'NUTS-001',
      slug: 'premium-almonds',
    });
    mockPrisma.orderItem.count.mockResolvedValue(0);
    mockPrisma.product.delete.mockResolvedValue({ id: 'prod-1' });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductsService,
        ProductCategoryResolverService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: TransactionRunnerService,
          useValue: new FakeTransactionRunner(mockPrisma),
        },
        { provide: CacheService, useValue: mockCacheService },
        { provide: AuditLogService, useValue: { log: jest.fn() } },
        {
          provide: CategoriesService,
          useValue: { assertLeafSubcategory: jest.fn() },
        },
      ],
    }).compile();

    service = module.get(ProductsService);
  });

  it('refuses a product that does not exist', async () => {
    mockPrisma.product.findUnique.mockResolvedValue(null);

    await expect(service.permanentRemove('missing')).rejects.toThrow(
      NotFoundException,
    );
    expect(mockPrisma.product.delete).not.toHaveBeenCalled();
  });

  it('refuses a product that appears in orders, and says to deactivate it', async () => {
    mockPrisma.orderItem.count.mockResolvedValue(4);

    const attempt = service.permanentRemove('prod-1');

    await expect(attempt).rejects.toThrow(ConflictException);
    await expect(attempt).rejects.toThrow(/4 order line\(s\).*Deactivate it/);
    expect(mockPrisma.orderItem.count).toHaveBeenCalledWith({
      where: { productId: 'prod-1' },
    });
    expect(mockPrisma.product.delete).not.toHaveBeenCalled();
  });

  it('deletes a product that was never ordered and does not touch the shared cache (the consumer clears it)', async () => {
    await service.permanentRemove('prod-1');

    expect(mockPrisma.product.delete).toHaveBeenCalledWith({
      where: { id: 'prod-1' },
    });
    expect(mockCacheService.del).not.toHaveBeenCalled();
  });

  it('reports an order placed during the delete as a conflict, not a bad request', async () => {
    mockPrisma.product.delete.mockRejectedValue(restrictViolation());

    await expect(service.permanentRemove('prod-1')).rejects.toThrow(
      ConflictException,
    );
  });

  it('rethrows an unrelated database failure unchanged', async () => {
    mockPrisma.product.delete.mockRejectedValue(new Error('connection lost'));

    await expect(service.permanentRemove('prod-1')).rejects.toThrow(
      'connection lost',
    );
  });
});
