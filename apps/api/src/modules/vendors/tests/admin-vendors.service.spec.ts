import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { AdminVendorsService } from '../services/admin-vendors.service';

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('failed', {
    code,
    clientVersion: '7.0.0',
  });

describe('AdminVendorsService: delete', () => {
  let prisma: any;
  let service: AdminVendorsService;
  let transactions: FakeTransactionRunner;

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
    transactions = new FakeTransactionRunner(prisma);
    service = new AdminVendorsService(prisma, transactions as never);
  });

  it('deletes a vendor with no history and publishes vendor.deleted with the store slug (the cache is cleared by the consumer)', async () => {
    await service.delete('admin-1', 'vendor-1');

    expect(prisma.vendor.delete).toHaveBeenCalledWith({
      where: { id: 'vendor-1' },
      select: expect.any(Object),
    });
    expect(transactions.published).toEqual([
      expect.objectContaining({
        type: 'vendor.deleted',
        actor: { type: 'admin', id: 'admin-1' },
        payload: { vendorId: 'vendor-1', storeSlug: 'nuts-store' },
      }),
    ]);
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
    expect(transactions.published).toEqual([]);
  });

  it('reports a vendor that does not exist as not found', async () => {
    prisma.vendor.delete.mockRejectedValue(prismaError('P2025'));

    await expect(service.delete('admin-1', 'missing')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('AdminVendorsService: moderation transitions', () => {
  let prisma: any;
  let transactions: FakeTransactionRunner;
  let service: AdminVendorsService;
  const emails = { sendVendorApprovedEmail: jest.fn() };

  const row = {
    id: 'vendor-1',
    isActive: true,
    isApproved: true,
    isVerified: false,
    updatedAt: new Date(),
    email: 'shop@nuts.dev',
    storeName: 'Nuts Store',
    storeSlug: 'nuts-store',
    firstName: 'Ada',
  };

  beforeEach(() => {
    prisma = {
      vendor: {
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue(row),
      },
    };
    transactions = new FakeTransactionRunner(prisma);
    service = new AdminVendorsService(prisma, transactions as never);
    emails.sendVendorApprovedEmail.mockReset();
  });

  it('publishes vendor.approved with what the email needs, and sends no email itself', async () => {
    prisma.vendor.findUnique.mockResolvedValue({ isApproved: false });

    await service.approve('admin-1', 'vendor-1');

    expect(transactions.published).toEqual([
      expect.objectContaining({
        type: 'vendor.approved',
        aggregate: { type: 'vendor', id: 'vendor-1' },
        actor: { type: 'admin', id: 'admin-1' },
        payload: {
          vendorId: 'vendor-1',
          email: 'shop@nuts.dev',
          storeName: 'Nuts Store',
          firstName: 'Ada',
          adminId: 'admin-1',
          storeSlug: 'nuts-store',
        },
      }),
    ]);
    expect(emails.sendVendorApprovedEmail).not.toHaveBeenCalled();
  });

  it.each([
    [
      'verify',
      'isVerified',
      false,
      'vendor.verified',
      { vendorId: 'vendor-1', adminId: 'admin-1', storeSlug: 'nuts-store' },
    ],
    [
      'deactivate',
      'isActive',
      true,
      'vendor.deactivated',
      {
        vendorId: 'vendor-1',
        by: 'ADMIN',
        adminId: 'admin-1',
        storeSlug: 'nuts-store',
      },
    ],
    [
      'reactivate',
      'isActive',
      false,
      'vendor.reactivated',
      {
        vendorId: 'vendor-1',
        by: 'ADMIN',
        adminId: 'admin-1',
        storeSlug: 'nuts-store',
      },
    ],
  ] as const)(
    '%s publishes %s',
    async (method, field, before, type, payload) => {
      prisma.vendor.findUnique.mockResolvedValue({ [field]: before });

      await service[method]('admin-1', 'vendor-1');

      expect(transactions.published).toEqual([
        expect.objectContaining({ type, payload }),
      ]);
    },
  );

  it('publishes nothing when the flag already had that value', async () => {
    prisma.vendor.findUnique.mockResolvedValue({ isApproved: true });

    await service.approve('admin-1', 'vendor-1');

    expect(transactions.published).toEqual([]);
  });

  it('publishes nothing when the update fails', async () => {
    transactions.discardOnRollback = true;
    prisma.vendor.findUnique.mockResolvedValue({ isApproved: false });
    prisma.vendor.update.mockRejectedValue(new Error('db down'));

    await expect(service.approve('admin-1', 'vendor-1')).rejects.toThrow(
      'db down',
    );
    expect(transactions.published).toEqual([]);
  });

  it('reports a missing vendor as not found and publishes nothing', async () => {
    prisma.vendor.findUnique.mockResolvedValue(null);

    await expect(service.approve('admin-1', 'x')).rejects.toThrow(
      NotFoundException,
    );
    expect(transactions.published).toEqual([]);
  });
});
