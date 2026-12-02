import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AdminVendorsService } from '../services/admin-vendors.service';

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('failed', {
    code,
    clientVersion: '7.0.0',
  });

describe('AdminVendorsService: delete', () => {
  let prisma: any;
  let cache: { del: jest.Mock; delByPattern: jest.Mock };
  let service: AdminVendorsService;

  const deletedVendor = {
    id: 'vendor-1',
    email: 'shop@nuts.dev',
    storeName: 'Nuts Store',
    storeSlug: 'nuts-store',
  };

  beforeEach(() => {
    prisma = {
      vendor: { delete: jest.fn().mockResolvedValue(deletedVendor) },
      orderItem: { count: jest.fn().mockResolvedValue(0) },
      walletTransaction: { count: jest.fn().mockResolvedValue(0) },
      vendorWallet: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    cache = {
      del: jest.fn().mockResolvedValue(undefined),
      delByPattern: jest.fn().mockResolvedValue(undefined),
    };
    service = new AdminVendorsService(prisma, cache as never, {} as never);
  });

  it('deletes a vendor with no history and clears its public caches', async () => {
    await service.delete('admin-1', 'vendor-1');

    expect(prisma.vendor.delete).toHaveBeenCalledWith({
      where: { id: 'vendor-1' },
      select: expect.any(Object),
    });
    expect(cache.del).toHaveBeenCalled();
    expect(cache.delByPattern).toHaveBeenCalled();
  });

  it('refuses a vendor with order lines and tells the admin to deactivate', async () => {
    prisma.orderItem.count.mockResolvedValue(9);

    const attempt = service.delete('admin-1', 'vendor-1');

    await expect(attempt).rejects.toThrow(ConflictException);
    await expect(attempt).rejects.toThrow(/Deactivate the vendor instead/);
    expect(prisma.vendor.delete).not.toHaveBeenCalled();
  });

  it('refuses a vendor with wallet transactions', async () => {
    prisma.walletTransaction.count.mockResolvedValue(1);

    await expect(service.delete('admin-1', 'vendor-1')).rejects.toThrow(
      ConflictException,
    );
    expect(prisma.vendor.delete).not.toHaveBeenCalled();
  });

  it('reports history that appears during the delete as a conflict', async () => {
    prisma.vendor.delete.mockRejectedValue(prismaError('P2003'));

    await expect(service.delete('admin-1', 'vendor-1')).rejects.toThrow(
      ConflictException,
    );
  });

  it('reports a vendor that does not exist as not found', async () => {
    prisma.vendor.delete.mockRejectedValue(prismaError('P2025'));

    await expect(service.delete('admin-1', 'missing')).rejects.toThrow(
      NotFoundException,
    );
  });
});
