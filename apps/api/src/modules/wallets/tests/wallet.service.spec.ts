import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  WalletTransactionReason,
  WalletTransactionType,
} from '@prisma/client';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { WalletService } from '../services/wallet.service';
import { FakeVendorLedger } from './fake-vendor-ledger-spec';

describe('WalletService', () => {
  let service: WalletService;
  let mockPrisma: any;
  let runner: FakeTransactionRunner;

  beforeEach(() => {
    mockPrisma = {
      userWallet: {
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      vendorWallet: {
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      walletTransaction: {
        create: jest.fn(),
      },
      vendorTransaction: {
        create: jest.fn(),
      },
      $transaction: jest.fn((callback: (tx: any) => Promise<unknown>) =>
        callback(mockPrisma),
      ),
    };

    runner = new FakeTransactionRunner(mockPrisma);
    service = new WalletService(mockPrisma, runner as never);
  });

  describe('getUserWallet', () => {
    it('returns wallet if found', async () => {
      const mockWallet = {
        id: 'w-1',
        userId: 'u-1',
        balance: new Prisma.Decimal(5000),
      };
      mockPrisma.userWallet.findUnique.mockResolvedValue(mockWallet);

      const wallet = await service.getUserWallet('u-1');
      expect(wallet).toEqual(mockWallet);
    });

    it('throws NotFoundException if user wallet does not exist', async () => {
      mockPrisma.userWallet.findUnique.mockResolvedValue(null);

      await expect(service.getUserWallet('u-missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('creditUserWallet', () => {
    it('rejects zero or negative amounts', async () => {
      await expect(
        service.creditUserWallet(
          'u-1',
          new Prisma.Decimal(0),
          WalletTransactionReason.REFERRAL,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.creditUserWallet(
          'u-1',
          new Prisma.Decimal(-100),
          WalletTransactionReason.REFERRAL,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('atomically increments wallet balance and writes transaction audit row', async () => {
      mockPrisma.userWallet.findUnique.mockResolvedValue({ id: 'w-1' });
      mockPrisma.userWallet.update.mockResolvedValue({
        id: 'w-1',
        balance: new Prisma.Decimal(1500),
      });
      mockPrisma.walletTransaction.create.mockResolvedValue({ id: 'wt-1' });

      await service.creditUserWallet(
        'u-1',
        new Prisma.Decimal(500),
        WalletTransactionReason.REFERRAL,
        'ref-123',
      );

      expect(mockPrisma.userWallet.update).toHaveBeenCalledWith({
        where: { userId: 'u-1' },
        data: { balance: { increment: new Prisma.Decimal(500) } },
      });

      expect(mockPrisma.walletTransaction.create).toHaveBeenCalledWith({
        data: {
          amount: new Prisma.Decimal(500),
          type: WalletTransactionType.CREDIT,
          reason: WalletTransactionReason.REFERRAL,
          referenceId: 'ref-123',
          userWalletId: 'w-1',
        },
      });
    });
  });

  describe('debitUserWallet', () => {
    it('prevents overdraft via atomic conditional updateMany (balance >= amount)', async () => {
      mockPrisma.userWallet.findUnique.mockResolvedValue({ id: 'w-1' });
      // updateMany returns count: 0 when balance is insufficient (race protection)
      mockPrisma.userWallet.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.debitUserWallet(
          'u-1',
          new Prisma.Decimal(1000),
          WalletTransactionReason.SALE,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockPrisma.userWallet.updateMany).toHaveBeenCalledWith({
        where: {
          userId: 'u-1',
          balance: { gte: new Prisma.Decimal(1000) },
        },
        data: {
          balance: { decrement: new Prisma.Decimal(1000) },
        },
      });

      expect(mockPrisma.walletTransaction.create).not.toHaveBeenCalled();
    });

    it('successfully debits when sufficient balance exists', async () => {
      mockPrisma.userWallet.findUnique.mockResolvedValue({ id: 'w-1' });
      mockPrisma.userWallet.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.walletTransaction.create.mockResolvedValue({ id: 'wt-2' });

      await service.debitUserWallet(
        'u-1',
        new Prisma.Decimal(300),
        WalletTransactionReason.SALE,
        'order-999',
      );

      expect(mockPrisma.walletTransaction.create).toHaveBeenCalledWith({
        data: {
          amount: new Prisma.Decimal(300),
          type: WalletTransactionType.DEBIT,
          reason: WalletTransactionReason.SALE,
          referenceId: 'order-999',
          userWalletId: 'w-1',
        },
      });
    });
  });

  describe('vendor wallet ledger (against the in-memory ledger)', () => {
    const D = (n: number | string) => new Prisma.Decimal(n);
    let ledger: FakeVendorLedger;
    let vendorRunner: FakeTransactionRunner;
    let vendors: WalletService;

    beforeEach(() => {
      ledger = new FakeVendorLedger();
      vendorRunner = ledger.runner();
      vendors = new WalletService(
        ledger.client as never,
        vendorRunner as never,
      );
    });

    it('creates the vendor wallet on the first credit, then credits pending and lifetime with a SALE row', async () => {
      expect(ledger.wallet('v-1')).toBeUndefined();

      await vendors.creditVendorPending('v-1', D('85.50'), 'order-1');

      expect(ledger.wallet('v-1')).toMatchObject({
        balance: D(0),
        pendingBalance: D('85.50'),
        lifetimeEarnings: D('85.50'),
      });
      expect(ledger.entriesFor('v-1')).toEqual([
        expect.objectContaining({
          type: WalletTransactionType.CREDIT,
          reason: WalletTransactionReason.SALE,
          referenceId: 'order-1',
          amount: D('85.50'),
        }),
      ]);
      expect(vendorRunner.runs).toEqual(['wallet.credit-vendor-pending']);
    });

    it('publishes wallet.credited in the same transaction, with the balances after', async () => {
      await vendors.creditVendorPending('v-1', D('85.50'), 'order-1');

      expect(vendorRunner.published).toEqual([
        {
          type: 'wallet.credited',
          aggregate: { type: 'wallet', id: 'vw-v-1' },
          actor: { type: 'system' },
          payload: {
            walletId: 'vw-v-1',
            vendorId: 'v-1',
            amount: '85.50',
            currency: 'ngn',
            reason: 'SALE',
            referenceId: 'order-1',
            balanceAfter: '0.00',
            pendingBalanceAfter: '85.50',
            lifetimeEarningsAfter: '85.50',
          },
        },
      ]);
    });

    it('settles pending into available with a COMMISSION row, and publishes wallet.credited and vendor.earnings_available', async () => {
      await vendors.creditVendorPending('v-1', D(100), 'order-1');
      vendorRunner.published.length = 0;

      await vendors.settleVendorEarning('v-1', D(100), 'order-1');

      expect(ledger.wallet('v-1')).toMatchObject({
        balance: D(100),
        pendingBalance: D(0),
        lifetimeEarnings: D(100),
      });
      expect(vendorRunner.published.map((e) => e.type)).toEqual([
        'wallet.credited',
        'vendor.earnings_available',
      ]);
      expect(vendorRunner.published[0].payload).toMatchObject({
        reason: 'COMMISSION',
        balanceAfter: '100.00',
        pendingBalanceAfter: '0.00',
      });
      expect(vendorRunner.published[1]).toMatchObject({
        aggregate: { type: 'vendor', id: 'v-1' },
        payload: {
          vendorId: 'v-1',
          amount: '100.00',
          orderId: 'order-1',
          balanceAfter: '100.00',
          pendingBalanceAfter: '0.00',
        },
      });
    });

    it('reverses pending earnings for a refund with a REFUND debit, and publishes wallet.debited', async () => {
      await vendors.creditVendorPending('v-1', D(100), 'order-1');
      vendorRunner.published.length = 0;

      await vendors.debitVendorPending('v-1', D(100), 'order-1');

      expect(ledger.wallet('v-1')).toMatchObject({
        balance: D(0),
        pendingBalance: D(0),
        lifetimeEarnings: D(0),
      });
      expect(ledger.entriesFor('v-1', 'REFUND')).toEqual([
        expect.objectContaining({ type: WalletTransactionType.DEBIT }),
      ]);
      expect(vendorRunner.published).toEqual([
        expect.objectContaining({
          type: 'wallet.debited',
          payload: expect.objectContaining({
            reason: 'REFUND',
            amount: '100.00',
            pendingBalanceAfter: '0.00',
            lifetimeEarningsAfter: '0.00',
          }),
        }),
      ]);
    });

    it.each([
      [
        'settle',
        (s: WalletService) => s.settleVendorEarning('v-1', D(500), 'order-1'),
      ],
      [
        'debit',
        (s: WalletService) => s.debitVendorPending('v-1', D(500), 'order-1'),
      ],
    ])(
      'a %s the pending balance cannot cover writes no ledger row, no balance change and no event',
      async (_name, call) => {
        await vendors.creditVendorPending('v-1', D(100), 'order-0');
        vendorRunner.published.length = 0;

        await expect(call(vendors)).rejects.toThrow(BadRequestException);

        expect(ledger.entriesFor('v-1')).toHaveLength(1);
        expect(ledger.wallet('v-1')?.pendingBalance).toEqual(D(100));
        expect(vendorRunner.published).toEqual([]);
      },
    );

    it.each([
      [
        'credit',
        () => Promise.resolve(),
        (s: WalletService) => s.creditVendorPending('v-1', D(100), 'o-1'),
      ],
      [
        'settle',
        (s: WalletService) => s.settleVendorEarning('v-1', D(100), 'o-1'),
        (s: WalletService) => s.settleVendorEarning('v-1', D(100), 'o-1'),
      ],
      [
        'debit',
        (s: WalletService) => s.debitVendorPending('v-1', D(100), 'o-1'),
        (s: WalletService) => s.debitVendorPending('v-1', D(100), 'o-1'),
      ],
    ])(
      'repeating a %s fails on the once-only ledger guard, moving no money and publishing nothing',
      async (_name, first, repeat) => {
        await vendors.creditVendorPending('v-1', D(100), 'o-1');
        await first(vendors);
        const wallet = { ...ledger.wallet('v-1') };
        const entries = ledger.entries.length;
        const published = vendorRunner.published.length;

        const error = await repeat(vendors).catch((e: unknown) => e);

        // the ledger row is written first, so the guard answers before any balance check
        expect(vendors.isLedgerAlreadyApplied(error)).toBe(true);
        expect(ledger.wallet('v-1')).toEqual(wallet);
        expect(ledger.entries).toHaveLength(entries);
        expect(vendorRunner.published).toHaveLength(published);
      },
    );

    it('treats only a unique violation as "already applied"', () => {
      const unique = new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'x',
      });
      expect(vendors.isLedgerAlreadyApplied(unique)).toBe(true);
      expect(vendors.isLedgerAlreadyApplied(new Error('dup'))).toBe(false);
    });

    it('a credit inside the caller’s transaction uses that transaction’s client and rolls back with it', async () => {
      const failing = vendorRunner;
      await expect(
        failing.run(
          async ({ tx }) => {
            await vendors.creditVendorPending('v-1', D(10), 'o-1', tx);
            throw new Error('caller failed');
          },
          { name: 'caller' },
        ),
      ).rejects.toThrow('caller failed');

      expect(ledger.entries).toHaveLength(0);
      expect(ledger.wallet('v-1')?.pendingBalance ?? D(0)).toEqual(D(0));
      expect(vendorRunner.published).toEqual([]);
    });

    it('rejects a zero or negative amount before touching anything', async () => {
      await expect(
        vendors.creditVendorPending('v-1', D(0), 'o'),
      ).rejects.toThrow(BadRequestException);
      expect(vendorRunner.runs).toHaveLength(0);
    });
  });

  describe('getVendorWalletWithTransactions (a read)', () => {
    const D = (n: number | string) => new Prisma.Decimal(n);

    it('returns zeros for a vendor with no wallet, and writes nothing', async () => {
      const prisma = {
        vendorWallet: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
          update: jest.fn(),
          upsert: jest.fn(),
          createMany: jest.fn(),
        },
        orderItem: { findMany: jest.fn() },
        walletTransaction: { create: jest.fn() },
      };
      const reader = new WalletService(prisma as never, runner as never);

      const wallet = await reader.getVendorWalletWithTransactions('v-1');

      expect(wallet).toMatchObject({
        id: '',
        balance: 0,
        pendingBalance: 0,
        lifetimeEarnings: 0,
        transactions: [],
      });
      expect(prisma.vendorWallet.create).not.toHaveBeenCalled();
      expect(prisma.vendorWallet.createMany).not.toHaveBeenCalled();
      expect(prisma.vendorWallet.upsert).not.toHaveBeenCalled();
      expect(prisma.vendorWallet.update).not.toHaveBeenCalled();
      expect(prisma.walletTransaction.create).not.toHaveBeenCalled();
      // the old recompute path loaded every order item; a read no longer does
      expect(prisma.orderItem.findMany).not.toHaveBeenCalled();
      expect(runner.runs).toEqual([]);
    });

    it('returns the stored wallet as it is, even when it is all zeros, and writes nothing', async () => {
      const prisma = {
        vendorWallet: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'vw-1',
            balance: D(0),
            pendingBalance: D(0),
            lifetimeEarnings: D(0),
            createdAt: new Date(0),
            updatedAt: new Date(0),
            transactions: [
              {
                id: 't-1',
                amount: D('12.30'),
                type: 'CREDIT',
                reason: 'SALE',
                referenceId: 'o-1',
                createdAt: new Date(0),
              },
            ],
          }),
          update: jest.fn(),
          create: jest.fn(),
        },
        orderItem: { findMany: jest.fn() },
      };
      const reader = new WalletService(prisma as never, runner as never);

      const wallet = await reader.getVendorWalletWithTransactions('v-1', 5);

      expect(wallet).toMatchObject({ id: 'vw-1', balance: 0 });
      expect(wallet.transactions[0]).toMatchObject({ amount: 12.3 });
      expect(prisma.vendorWallet.update).not.toHaveBeenCalled();
      expect(prisma.vendorWallet.create).not.toHaveBeenCalled();
      expect(prisma.orderItem.findMany).not.toHaveBeenCalled();
    });
  });

  describe('reconcileVendorWallet (admin and script only)', () => {
    const D = (n: number | string) => new Prisma.Decimal(n);
    let ledger: FakeVendorLedger;
    let vendorRunner: FakeTransactionRunner;
    let vendors: WalletService;

    const order = (id: string, status: string, unitPrice = 100) => ({
      id,
      status,
      items: [
        { vendorId: 'v-1', quantity: 2, unitPrice: D(unitPrice) },
        { vendorId: 'v-2', quantity: 1, unitPrice: D(50) },
      ],
    });

    beforeEach(() => {
      ledger = new FakeVendorLedger();
      vendorRunner = ledger.runner();
      vendors = new WalletService(
        ledger.client as never,
        vendorRunner as never,
      );
    });

    it('rebuilds the missing SALE and COMMISSION entries from paid and delivered orders, in Decimal', async () => {
      ledger.orders = [
        order('o-paid', 'PROCESSING', 33.33),
        order('o-delivered', 'DELIVERED'),
        order('o-pending', 'PENDING'),
        order('o-cancelled', 'CANCELLED'),
      ];

      const result = await vendors.reconcileVendorWallet('v-1');

      expect(result).toMatchObject({ credited: 2, settled: 1, reversed: 0 });
      // 33.33 x 2 x 0.85 = 56.661 -> 56.66 pending; 100 x 2 x 0.85 = 170.00 settled
      expect(ledger.wallet('v-1')).toMatchObject({
        balance: D('170.00'),
        pendingBalance: D('56.66'),
        lifetimeEarnings: D('226.66'),
      });
      expect(
        ledger
          .entriesFor('v-1')
          .map((e) => e.reason)
          .sort(),
      ).toEqual(['COMMISSION', 'SALE', 'SALE']);
    });

    it('is idempotent: a second run writes nothing and changes no balance', async () => {
      ledger.orders = [order('o-1', 'DELIVERED'), order('o-2', 'PROCESSING')];
      await vendors.reconcileVendorWallet('v-1');
      const wallet = { ...ledger.wallet('v-1') };
      const entries = ledger.entries.length;
      ledger.writes.length = 0;

      const again = await vendors.reconcileVendorWallet('v-1');

      expect(again).toMatchObject({ credited: 0, settled: 0, reversed: 0 });
      expect(again.problems).toEqual([]);
      expect(ledger.entries).toHaveLength(entries);
      expect(ledger.wallet('v-1')).toEqual(wallet);
      expect(ledger.writes).toEqual([]);
    });

    it('only completes what is missing: a delivered order that was already credited is just settled', async () => {
      ledger.orders = [order('o-1', 'DELIVERED')];
      await vendors.creditVendorPending('v-1', D(170), 'o-1');

      const result = await vendors.reconcileVendorWallet('v-1');

      expect(result).toMatchObject({ credited: 0, settled: 1 });
      expect(ledger.wallet('v-1')).toMatchObject({
        balance: D(170),
        pendingBalance: D(0),
        lifetimeEarnings: D(170),
      });
    });

    it('reverses a refunded order that still holds pending earnings, and reports one already settled', async () => {
      ledger.orders = [order('o-ref', 'REFUNDED'), order('o-set', 'REFUNDED')];
      await vendors.creditVendorPending('v-1', D(170), 'o-ref');
      await vendors.creditVendorPending('v-1', D(170), 'o-set');
      await vendors.settleVendorEarning('v-1', D(170), 'o-set');

      const result = await vendors.reconcileVendorWallet('v-1');

      expect(result.reversed).toBe(1);
      expect(result.problems).toEqual([expect.stringContaining('o-set')]);
      expect(ledger.wallet('v-1')).toMatchObject({
        balance: D(170),
        pendingBalance: D(0),
      });
    });

    it('announces nothing, and never writes a balance as an absolute value', async () => {
      ledger.orders = [order('o-1', 'DELIVERED')];
      vendorRunner.published.length = 0;

      await vendors.reconcileVendorWallet('v-1');

      expect(vendorRunner.published).toEqual([]);
      // balances only ever moved through atomic increments (the fake rejects nothing else): the
      // wallet row was created empty and then incremented
      expect(ledger.writes).not.toContain('vendorWallet.set');
    });

    it('does nothing, and creates no wallet, for a vendor with no paid orders', async () => {
      ledger.orders = [order('o-1', 'PENDING')];

      const result = await vendors.reconcileVendorWallet('v-1');

      expect(result).toMatchObject({ credited: 0, settled: 0, reversed: 0 });
      expect(ledger.wallet('v-1')).toBeUndefined();
    });
  });
});
