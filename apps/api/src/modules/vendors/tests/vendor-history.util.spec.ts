import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { assertVendorHasNoHistory } from '../utils/vendor-history.util';

const money = (value: number) => new Prisma.Decimal(value);

describe('assertVendorHasNoHistory', () => {
  let prisma: any;

  beforeEach(() => {
    prisma = {
      orderItem: { count: jest.fn().mockResolvedValue(0) },
      walletTransaction: { count: jest.fn().mockResolvedValue(0) },
      vendorWallet: { findUnique: jest.fn().mockResolvedValue(null) },
    };
  });

  it('passes for a vendor with no orders, ledger rows or wallet', async () => {
    await expect(
      assertVendorHasNoHistory(prisma, 'vendor-1', 'Deactivate instead.'),
    ).resolves.toBeUndefined();
  });

  it('passes for a vendor whose wallet exists but is empty', async () => {
    prisma.vendorWallet.findUnique.mockResolvedValue({
      balance: money(0),
      pendingBalance: money(0),
      lifetimeEarnings: money(0),
    });

    await expect(
      assertVendorHasNoHistory(prisma, 'vendor-1', 'Deactivate instead.'),
    ).resolves.toBeUndefined();
  });

  it('looks up history by the vendor id', async () => {
    await assertVendorHasNoHistory(prisma, 'vendor-9', 'x');

    expect(prisma.orderItem.count).toHaveBeenCalledWith({
      where: { vendorId: 'vendor-9' },
    });
    expect(prisma.walletTransaction.count).toHaveBeenCalledWith({
      where: { vendorWallet: { vendorId: 'vendor-9' } },
    });
    expect(prisma.vendorWallet.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { vendorId: 'vendor-9' } }),
    );
  });

  it('refuses a vendor with order lines and names the alternative', async () => {
    prisma.orderItem.count.mockResolvedValue(12);

    const attempt = assertVendorHasNoHistory(
      prisma,
      'vendor-1',
      'Deactivate the vendor instead.',
    );

    await expect(attempt).rejects.toThrow(ConflictException);
    await expect(attempt).rejects.toThrow(/12 order line\(s\)/);
    await expect(attempt).rejects.toThrow(/Deactivate the vendor instead\./);
  });

  it('refuses a vendor with wallet ledger rows', async () => {
    prisma.walletTransaction.count.mockResolvedValue(5);

    await expect(
      assertVendorHasNoHistory(prisma, 'vendor-1', 'x'),
    ).rejects.toThrow(/5 wallet transaction\(s\)/);
  });

  it.each([
    [
      'balance',
      {
        balance: money(10),
        pendingBalance: money(0),
        lifetimeEarnings: money(0),
      },
    ],
    [
      'pending balance',
      {
        balance: money(0),
        pendingBalance: money(10),
        lifetimeEarnings: money(0),
      },
    ],
    [
      'lifetime earnings',
      {
        balance: money(0),
        pendingBalance: money(0),
        lifetimeEarnings: money(10),
      },
    ],
  ])('refuses a vendor with a non-zero %s', async (_label, wallet) => {
    prisma.vendorWallet.findUnique.mockResolvedValue(wallet);

    await expect(
      assertVendorHasNoHistory(prisma, 'vendor-1', 'x'),
    ).rejects.toThrow(/wallet balance/);
  });

  it('lists every reason when there are several', async () => {
    prisma.orderItem.count.mockResolvedValue(2);
    prisma.walletTransaction.count.mockResolvedValue(4);
    prisma.vendorWallet.findUnique.mockResolvedValue({
      balance: money(5),
      pendingBalance: money(0),
      lifetimeEarnings: money(0),
    });

    await expect(
      assertVendorHasNoHistory(prisma, 'vendor-1', 'x'),
    ).rejects.toThrow(
      /2 order line\(s\), 4 wallet transaction\(s\), a wallet balance/,
    );
  });
});
