import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { VendorsService } from '../services/vendors.service';

describe('VendorsService', () => {
  let service: VendorsService;
  let mockPrisma: any;
  let mockCache: any;
  let transactions: FakeTransactionRunner;

  const baseVendorRecord = {
    id: 'vendor-1',
    email: 'shop@nuts.dev',
    storeName: 'Nuts Store',
    storeSlug: 'nuts-store',
    storeDescription: 'The freshest nuts',
    businessPhone: '+234800000001',
    businessEmail: 'biz@nuts.dev',
    storeLogoUrl: null,
    storeLogoAltText: null,
    isVerified: false,
    isActive: true,
    isApproved: true,
    firstName: 'Ada',
    lastName: 'Obi',
    phone: '+234800000001',
    tokenVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    password: '$2b$12$hashedpassword',
    avatarUrl: null,
    authProvider: 'LOCAL',
  };

  beforeEach(() => {
    mockPrisma = {
      vendor: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      category: {
        findMany: jest.fn(),
      },
      orderItem: { count: jest.fn().mockResolvedValue(0) },
      walletTransaction: { count: jest.fn().mockResolvedValue(0) },
      vendorWallet: { findUnique: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn(),
    };

    mockCache = {
      del: jest.fn().mockResolvedValue(undefined),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      wrapStale: jest.fn(
        (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn(),
      ),
    };

    transactions = new FakeTransactionRunner(mockPrisma);
    service = new VendorsService(mockPrisma, mockCache, transactions as never);
  });

  // ===========================================================================
  // GET PROFILE
  // ===========================================================================
  describe('getProfile()', () => {
    it('returns vendor profile when vendor exists', async () => {
      mockPrisma.vendor.findUnique.mockResolvedValue(baseVendorRecord);

      const profile = await service.getProfile('vendor-1');

      expect(mockPrisma.vendor.findUnique).toHaveBeenCalledWith({
        where: { id: 'vendor-1' },
        select: expect.any(Object),
      });
      expect(profile.id).toBe('vendor-1');
      expect(profile.email).toBe('shop@nuts.dev');
    });

    it('throws NotFoundException when vendor does not exist', async () => {
      mockPrisma.vendor.findUnique.mockResolvedValue(null);

      await expect(service.getProfile('vendor-nonexistent')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ===========================================================================
  // PROFILE UPDATE
  // ===========================================================================
  describe('updateProfile()', () => {
    it('converts P2002 to ConflictException when updated store slug is already taken', async () => {
      mockPrisma.vendor.findUnique.mockResolvedValue(baseVendorRecord);
      const p2002 = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint on storeSlug',
        { code: 'P2002', clientVersion: '7.8.0' },
      );
      mockPrisma.vendor.update.mockRejectedValue(p2002);

      await expect(
        service.updateProfile('vendor-1', { storeName: 'Existing Store' }),
      ).rejects.toThrow(ConflictException);
    });

    it('leaves the old and new store cache keys to the consumer: it publishes both slugs and clears nothing itself', async () => {
      const updatedVendor = {
        ...baseVendorRecord,
        storeName: 'New Store',
        storeSlug: 'new-store',
      };
      mockPrisma.vendor.findUnique.mockResolvedValue(baseVendorRecord);
      mockPrisma.vendor.update.mockResolvedValue(updatedVendor);

      await service.updateProfile('vendor-1', { storeName: 'New Store' });

      expect(mockCache.del).not.toHaveBeenCalled();
      expect(transactions.published).toEqual([
        expect.objectContaining({
          type: 'vendor.profile_updated',
          payload: expect.objectContaining({
            storeSlug: 'new-store',
            previousStoreSlug: 'nuts-store',
          }),
        }),
      ]);
    });

    it('publishes vendor.profile_updated with the changed field names (never values) and the old slug', async () => {
      mockPrisma.vendor.findUnique.mockResolvedValue(baseVendorRecord);
      mockPrisma.vendor.update.mockResolvedValue({
        ...baseVendorRecord,
        storeName: 'New Store',
        storeSlug: 'new-store',
      });

      await service.updateProfile('vendor-1', {
        storeName: 'New Store',
        phone: '+2340000',
      });

      expect(transactions.published).toEqual([
        expect.objectContaining({
          type: 'vendor.profile_updated',
          aggregate: { type: 'vendor', id: 'vendor-1' },
          payload: {
            vendorId: 'vendor-1',
            fields: ['phone', 'storeName', 'storeSlug'],
            storeSlug: 'new-store',
            previousStoreSlug: 'nuts-store',
          },
        }),
      ]);
    });

    it('publishes nothing when the update fails', async () => {
      transactions.discardOnRollback = true;
      mockPrisma.vendor.findUnique.mockResolvedValue(baseVendorRecord);
      mockPrisma.vendor.update.mockRejectedValue(new Error('db down'));

      await expect(
        service.updateProfile('vendor-1', { phone: '+2340000' }),
      ).rejects.toThrow('db down');
      expect(transactions.published).toEqual([]);
    });
  });

  // ===========================================================================
  // DEACTIVATE
  // ===========================================================================
  describe('deactivateProfile()', () => {
    it('revokes vendor session tokens and increments tokenVersion to invalidate all active JWTs', async () => {
      mockPrisma.vendor.findUnique.mockResolvedValue(baseVendorRecord);
      mockPrisma.vendor.update.mockResolvedValue({
        ...baseVendorRecord,
        isActive: false,
        refreshToken: null,
        refreshTokenId: null,
        tokenVersion: 2,
      });

      await service.deactivateProfile('vendor-1');

      expect(mockPrisma.vendor.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isActive: false,
            refreshToken: null,
            refreshTokenId: null,
            tokenVersion: { increment: 1 },
          }),
        }),
      );
      expect(mockCache.del).not.toHaveBeenCalled();
      expect(transactions.published).toEqual([
        expect.objectContaining({
          type: 'vendor.deactivated',
          payload: {
            vendorId: 'vendor-1',
            by: 'VENDOR',
            storeSlug: baseVendorRecord.storeSlug,
          },
        }),
      ]);
    });
  });

  // ===========================================================================
  // REACTIVATE
  // ===========================================================================
  describe('reactivate()', () => {
    it('reactivates deactivated vendor when valid credentials supplied', async () => {
      const hashedPassword = await bcrypt.hash('SecretPass1!', 10);
      mockPrisma.vendor.findUnique.mockResolvedValue({
        id: 'vendor-1',
        password: hashedPassword,
        isActive: false,
        storeName: 'Nuts Store',
        storeSlug: 'nuts-store',
        isApproved: true,
      });
      mockPrisma.vendor.update.mockResolvedValue({
        ...baseVendorRecord,
        isActive: true,
      });

      const res = await service.reactivate({
        email: 'shop@nuts.dev',
        password: 'SecretPass1!',
      });

      expect(res.isActive).toBe(true);
      expect(transactions.published).toEqual([
        expect.objectContaining({
          type: 'vendor.reactivated',
          payload: {
            vendorId: 'vendor-1',
            by: 'VENDOR',
            storeSlug: baseVendorRecord.storeSlug,
          },
        }),
      ]);
      expect(mockPrisma.vendor.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'vendor-1' },
          data: expect.objectContaining({
            isActive: true,
            deactivatedAt: null,
          }),
        }),
      );
    });

    it('rejects reactivation with UnauthorizedException on incorrect password', async () => {
      const hashedPassword = await bcrypt.hash('SecretPass1!', 10);
      mockPrisma.vendor.findUnique.mockResolvedValue({
        id: 'vendor-1',
        password: hashedPassword,
        isActive: false,
        storeName: 'Nuts Store',
        storeSlug: 'nuts-store',
        isApproved: true,
      });

      await expect(
        service.reactivate({
          email: 'shop@nuts.dev',
          password: 'WrongPassword!',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  // ===========================================================================
  // DELETE PROFILE
  // ===========================================================================
  describe('deleteProfile()', () => {
    it('deletes the vendor and publishes vendor.deleted with the store slug (the consumer clears the store caches)', async () => {
      mockPrisma.vendor.delete.mockResolvedValue({
        id: 'vendor-1',
        email: 'shop@nuts.dev',
        storeName: 'Nuts Store',
        storeSlug: 'nuts-store',
      });

      await service.deleteProfile('vendor-1');

      expect(mockPrisma.vendor.delete).toHaveBeenCalledWith({
        where: { id: 'vendor-1' },
        select: expect.any(Object),
      });
      expect(mockCache.del).not.toHaveBeenCalled();
      expect(transactions.published).toEqual([
        expect.objectContaining({
          type: 'vendor.deleted',
          payload: { vendorId: 'vendor-1', storeSlug: 'nuts-store' },
        }),
      ]);
    });

    it('throws NotFoundException if vendor does not exist', async () => {
      const p2025 = new Prisma.PrismaClientKnownRequestError('Not found', {
        code: 'P2025',
        clientVersion: '7.8.0',
      });
      mockPrisma.vendor.delete.mockRejectedValue(p2025);

      await expect(service.deleteProfile('non-existent')).rejects.toThrow(
        NotFoundException,
      );
      expect(transactions.published).toEqual([]);
    });

    it('refuses to delete a store that has order lines', async () => {
      mockPrisma.orderItem.count.mockResolvedValue(7);

      const attempt = service.deleteProfile('vendor-1');

      await expect(attempt).rejects.toThrow(ConflictException);
      await expect(attempt).rejects.toThrow(/7 order line\(s\)/);
      expect(mockPrisma.vendor.delete).not.toHaveBeenCalled();
    });

    it('refuses to delete a store that has wallet transactions', async () => {
      mockPrisma.walletTransaction.count.mockResolvedValue(3);

      await expect(service.deleteProfile('vendor-1')).rejects.toThrow(
        ConflictException,
      );
      expect(mockPrisma.vendor.delete).not.toHaveBeenCalled();
    });

    it('refuses to delete a store with money in its wallet', async () => {
      mockPrisma.vendorWallet.findUnique.mockResolvedValue({
        balance: new Prisma.Decimal(0),
        pendingBalance: new Prisma.Decimal(1200),
        lifetimeEarnings: new Prisma.Decimal(0),
      });

      await expect(service.deleteProfile('vendor-1')).rejects.toThrow(
        /wallet balance/,
      );
      expect(mockPrisma.vendor.delete).not.toHaveBeenCalled();
    });

    it('reports history that appears during the delete as a conflict', async () => {
      mockPrisma.vendor.delete.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Foreign key failed', {
          code: 'P2003',
          clientVersion: '7.8.0',
        }),
      );

      await expect(service.deleteProfile('vendor-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  // ===========================================================================
  // PUBLIC STORE ENDPOINTS: nothing private may leave the building
  // ===========================================================================
  describe('public store endpoints', () => {
    const PRIVATE_FIELDS = [
      'email',
      'phone',
      'businessPhone',
      'businessEmail',
      'firstName',
      'lastName',
      'isActive',
      'isApproved',
      'tokenVersion',
      'password',
      'avatarUrl',
      'authProvider',
      'updatedAt',
    ];
    const PUBLIC_FIELDS = [
      'categories',
      'createdAt',
      'id',
      'isVerified',
      'storeDescription',
      'storeLogoAltText',
      'storeLogoUrl',
      'storeName',
      'storeSlug',
    ];

    const expectPublicOnly = (store: Record<string, unknown>) => {
      for (const field of PRIVATE_FIELDS) {
        expect(store).not.toHaveProperty(field);
      }
      expect(Object.keys(store).sort()).toEqual(PUBLIC_FIELDS);
    };

    const selectedColumns = (call: any): string[] =>
      Object.keys(call.select).filter((key) => key !== 'products');

    beforeEach(() => {
      mockPrisma.category.findMany.mockResolvedValue([]);
    });

    it('lists vendors without any private field, even if the database returned more', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([
        { ...baseVendorRecord, products: [] },
      ]);

      const vendors = await service.findAllPublicVendors();

      expect(vendors).toHaveLength(1);
      expectPublicOnly(vendors[0] as unknown as Record<string, unknown>);
      const [call] = mockPrisma.vendor.findMany.mock.calls[0];
      for (const field of [
        'email',
        'phone',
        'businessPhone',
        'businessEmail',
        'firstName',
        'lastName',
        'tokenVersion',
      ]) {
        expect(selectedColumns(call)).not.toContain(field);
      }
    });

    it('returns a store by slug without any private field', async () => {
      mockPrisma.vendor.findUnique.mockResolvedValue({
        ...baseVendorRecord,
        products: [],
      });

      const store = await service.findStoreBySlug('nuts-store');

      expectPublicOnly(store as unknown as Record<string, unknown>);
      const [call] = mockPrisma.vendor.findUnique.mock.calls[0];
      expect(selectedColumns(call)).not.toContain('email');
      expect(selectedColumns(call)).not.toContain('phone');
    });

    it('returns the store with its products without any private field', async () => {
      mockPrisma.vendor.findUnique.mockResolvedValue({
        ...baseVendorRecord,
        products: [],
      });

      const result = await service.findStoreProducts('nuts-store');

      expectPublicOnly(result.store as unknown as Record<string, unknown>);
      const [call] = mockPrisma.vendor.findUnique.mock.calls[0];
      expect(selectedColumns(call)).not.toContain('email');
      expect(selectedColumns(call)).not.toContain('businessPhone');
    });

    it('still hides stores that are inactive or not approved', async () => {
      mockPrisma.vendor.findUnique.mockResolvedValue({
        ...baseVendorRecord,
        isApproved: false,
        products: [],
      });

      await expect(service.findStoreProducts('nuts-store')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('caches under versioned keys so payloads cached before the fix are never served', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([]);
      mockPrisma.vendor.findUnique.mockResolvedValue({
        ...baseVendorRecord,
        products: [],
      });

      await service.findAllPublicVendors();
      await service.findStoreBySlug('nuts-store');
      await service.findStoreProducts('nuts-store');

      const keys = mockCache.wrapStale.mock.calls.map(
        (call: unknown[]) => call[0] as string,
      );
      expect(keys[0]).toMatch(/^vendors:public:v2:/);
      expect(keys[1]).toBe('vendor:store:nuts-store:v3');
      expect(keys[2]).toBe('vendor:store:nuts-store:products:v3');
    });
  });

  describe('findFeaturedPublicVendors()', () => {
    it('is cached under a key the store-list invalidation already clears, one entry per limit', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([]);

      await service.findFeaturedPublicVendors(8);
      await service.findFeaturedPublicVendors(100);
      await service.findFeaturedPublicVendors(0);

      const keys = mockCache.wrapStale.mock.calls.map(
        (call: unknown[]) => call[0] as string,
      );
      // `vendors:public:*` is what cache-invalidation-keys.util.ts clears when a store changes.
      expect(keys).toEqual([
        'vendors:public:featured:8',
        'vendors:public:featured:12',
        'vendors:public:featured:8',
      ]);
    });

    it('does not ask the database again while the cached answer is fresh', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([]);
      const store = new Map<string, unknown>();
      mockCache.wrapStale.mockImplementation(
        async (key: string, _ttl: number, fn: () => Promise<unknown>) => {
          if (!store.has(key)) store.set(key, await fn());
          return store.get(key);
        },
      );

      await service.findFeaturedPublicVendors(8);
      await service.findFeaturedPublicVendors(8);

      expect(mockPrisma.vendor.findMany).toHaveBeenCalledTimes(1);
    });
  });
});
