import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, ROLE } from '@prisma/client';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { UsersService } from '../services/users.service';

const decimal = (value: number) => new Prisma.Decimal(value);

const foreignKeyError = () =>
  new Prisma.PrismaClientKnownRequestError('Foreign key constraint failed', {
    code: 'P2003',
    clientVersion: '7.0.0',
  });

describe('UsersService: account removal', () => {
  let prisma: any;
  let cache: { del: jest.Mock };
  let service: UsersService;
  let transactions: FakeTransactionRunner;

  const activeUser = {
    id: 'user-1',
    role: ROLE.USER,
    isActive: true,
    scheduledPermanentDeleteAt: null as Date | null,
  };

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(activeUser),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        delete: jest.fn().mockResolvedValue({ id: 'user-1' }),
      },
      userAuthSession: { updateMany: jest.fn().mockResolvedValue({}) },
      pushSubscription: { deleteMany: jest.fn().mockResolvedValue({}) },
      shippingAddress: { deleteMany: jest.fn().mockResolvedValue({}) },
      userKnownDevice: { deleteMany: jest.fn().mockResolvedValue({}) },
      order: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({}),
      },
      cart: {
        findFirst: jest.fn().mockResolvedValue(null),
        deleteMany: jest.fn().mockResolvedValue({}),
      },
      payment: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({}),
      },
      walletTransaction: { count: jest.fn().mockResolvedValue(0) },
      userWallet: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    cache = { del: jest.fn().mockResolvedValue(undefined) };
    transactions = new FakeTransactionRunner(prisma);
    transactions.discardOnRollback = true;
    service = new UsersService(
      prisma,
      { get: jest.fn() } as never,
      cache as never,
      { log: jest.fn() } as never,
      transactions as never,
    );
  });

  describe('permanentDelete (the self-service delete route)', () => {
    it('refuses to delete an account that does not exist', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.permanentDelete('missing')).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it('never deletes an admin account', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...activeUser,
        role: ROLE.ADMIN,
      });

      await expect(service.permanentDelete('user-1')).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it('removes an account that has no history at all', async () => {
      const outcome = await service.permanentDelete('user-1');

      expect(outcome).toEqual({ deleted: true });
      expect(prisma.user.delete).toHaveBeenCalledWith({
        where: { id: 'user-1' },
      });
      expect(cache.del).toHaveBeenCalledWith('user:active:user-1');
      expect(transactions.published.map((e) => e.type)).toEqual([
        'user.deletion_requested',
        'user.anonymised',
        'user.deleted',
      ]);
    });

    it.each([
      ['an order', 'order'],
      ['a cart', 'cart'],
      ['a payment', 'payment'],
    ])(
      'deactivates instead of deleting an account with %s',
      async (_n, key) => {
        prisma[key].findFirst.mockResolvedValue({ id: 'x' });

        const outcome = await service.permanentDelete('user-1');

        expect(outcome.deleted).toBe(false);
        expect(prisma.user.delete).not.toHaveBeenCalled();
        expect(prisma.user.updateMany).toHaveBeenCalledWith({
          where: { id: 'user-1', isActive: true },
          data: expect.objectContaining({
            isActive: false,
            scheduledPermanentDeleteAt: expect.any(Date),
          }),
        });
        expect(transactions.published.map((e) => e.type)).toEqual([
          'user.deactivated',
          'user.deletion_requested',
        ]);
      },
    );

    it('deactivates instead of deleting an account with wallet ledger rows', async () => {
      prisma.walletTransaction.count.mockResolvedValue(3);

      const outcome = await service.permanentDelete('user-1');

      expect(outcome.deleted).toBe(false);
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it('deactivates instead of deleting an account with money in its wallet', async () => {
      prisma.userWallet.findUnique.mockResolvedValue({ balance: decimal(500) });

      const outcome = await service.permanentDelete('user-1');

      expect(outcome.deleted).toBe(false);
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it('treats an empty wallet as no history', async () => {
      prisma.userWallet.findUnique.mockResolvedValue({ balance: decimal(0) });

      const outcome = await service.permanentDelete('user-1');

      expect(outcome).toEqual({ deleted: true });
    });

    it('returns the deactivation details for the caller to show', async () => {
      prisma.order.findFirst.mockResolvedValue({ id: 'order-1' });

      const outcome = await service.permanentDelete('user-1');

      expect(outcome).toMatchObject({
        deleted: false,
        deactivation: {
          message: expect.any(String),
          scheduledPermanentDeleteAt: expect.any(Date),
        },
      });
    });

    it('falls back to deactivation when the database still refuses the delete', async () => {
      prisma.user.delete.mockRejectedValue(foreignKeyError());

      const outcome = await service.permanentDelete('user-1');

      expect(outcome.deleted).toBe(false);
      expect(prisma.user.updateMany).toHaveBeenCalled();
      // The failed delete rolled back its anonymisation events; only the deactivation remains.
      expect(transactions.published.map((e) => e.type)).toEqual([
        'user.deactivated',
        'user.deletion_requested',
      ]);
    });

    it('rethrows an unrelated database failure', async () => {
      prisma.user.delete.mockRejectedValue(new Error('connection lost'));

      await expect(service.permanentDelete('user-1')).rejects.toThrow(
        'connection lost',
      );
    });

    it('reports an already deactivated account with history without deactivating it again', async () => {
      const scheduled = new Date('2027-02-01T00:00:00.000Z');
      prisma.user.findUnique.mockResolvedValue({
        ...activeUser,
        isActive: false,
        scheduledPermanentDeleteAt: scheduled,
      });
      prisma.order.findFirst.mockResolvedValue({ id: 'order-1' });

      const outcome = await service.permanentDelete('user-1');

      expect(outcome).toMatchObject({
        deleted: false,
        deactivation: { scheduledPermanentDeleteAt: scheduled },
      });
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
      expect(prisma.user.delete).not.toHaveBeenCalled();
      expect(transactions.published.map((e) => e.type)).toEqual([
        'user.deletion_requested',
      ]);
    });
  });

  describe('permanentRemove (the admin hard delete)', () => {
    const cleanUser = {
      id: 'user-1',
      role: ROLE.USER,
      orders: [],
      carts: [],
      payments: [],
    };

    it('refuses a user with wallet ledger rows', async () => {
      prisma.walletTransaction.count.mockResolvedValue(2);

      await expect(
        service.permanentRemove('user-1', 'admin-1', undefined, undefined, {
          ...cleanUser,
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it('refuses a user with money in the wallet', async () => {
      prisma.userWallet.findUnique.mockResolvedValue({ balance: decimal(10) });

      await expect(
        service.permanentRemove('user-1', 'admin-1', undefined, undefined, {
          ...cleanUser,
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it('refuses a user with orders', async () => {
      await expect(
        service.permanentRemove('user-1', 'admin-1', undefined, undefined, {
          ...cleanUser,
          orders: [{ id: 'order-1' }],
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it('reports a foreign key refusal as a conflict, not a bad request', async () => {
      prisma.user.delete.mockRejectedValue(foreignKeyError());

      await expect(
        service.permanentRemove('user-1', 'admin-1', undefined, undefined, {
          ...cleanUser,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('deletes a user with no history', async () => {
      await service.permanentRemove('user-1', 'admin-1', undefined, undefined, {
        ...cleanUser,
      });

      expect(prisma.user.delete).toHaveBeenCalledWith({
        where: { id: 'user-1' },
      });
      expect(transactions.published.map((e) => e.type)).toEqual([
        'user.anonymised',
        'user.deleted',
      ]);
    });
  });

  describe('deleteSingleAccount (the account-deletion workflow activity)', () => {
    const deactivated = { ...activeUser, isActive: false };

    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue(deactivated);
    });

    it('returns false for an account that is already gone', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.deleteSingleAccount('user-1')).resolves.toBe(false);
      expect(transactions.runs).toEqual([]);
    });

    it('returns false and changes nothing for an account that is active again', async () => {
      prisma.user.findUnique.mockResolvedValue(activeUser);

      await expect(service.deleteSingleAccount('user-1')).resolves.toBe(false);
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
      expect(transactions.published).toEqual([]);
    });

    it('returns false and publishes nothing when the account was reactivated between the check and the claim', async () => {
      prisma.user.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.deleteSingleAccount('user-1')).resolves.toBe(false);
      expect(prisma.user.delete).not.toHaveBeenCalled();
      expect(prisma.userAuthSession.updateMany).not.toHaveBeenCalled();
      expect(transactions.published).toEqual([]);
    });

    it('hard-deletes an account with no history, after anonymising it, and publishes user.anonymised then user.deleted', async () => {
      await expect(service.deleteSingleAccount('user-1')).resolves.toBe(true);

      expect(prisma.user.updateMany).toHaveBeenCalledWith({
        where: { id: 'user-1', isActive: false },
        data: expect.objectContaining({
          email: 'deleted-user-1@anonymised.invalid',
          password: null,
          firstName: null,
          lastName: null,
          phone: null,
        }),
      });
      expect(prisma.user.delete).toHaveBeenCalledWith({
        where: { id: 'user-1' },
      });
      expect(prisma.order.updateMany).not.toHaveBeenCalled();
      expect(transactions.published).toEqual([
        expect.objectContaining({
          type: 'user.anonymised',
          aggregate: { type: 'user', id: 'user-1' },
          payload: { userId: 'user-1', hadHistory: false },
        }),
        expect.objectContaining({
          type: 'user.deleted',
          payload: { userId: 'user-1', rowRemoved: true },
        }),
      ]);
      expect(cache.del).toHaveBeenCalledWith('user:active:user-1');
    });

    it.each([
      ['an order', () => prisma.order.findFirst.mockResolvedValue({ id: 'o' })],
      ['a cart', () => prisma.cart.findFirst.mockResolvedValue({ id: 'c' })],
      [
        'a payment',
        () => prisma.payment.findFirst.mockResolvedValue({ id: 'p' }),
      ],
      [
        'wallet ledger rows',
        () => prisma.walletTransaction.count.mockResolvedValue(2),
      ],
    ])(
      'anonymises in place, keeps the row and the history, for an account with %s',
      async (_name, arrange) => {
        arrange();

        await expect(service.deleteSingleAccount('user-1')).resolves.toBe(true);

        // Personal data cleared, email freed, sessions, tokens and push subscriptions removed.
        expect(prisma.user.updateMany).toHaveBeenCalledWith({
          where: { id: 'user-1', isActive: false },
          data: expect.objectContaining({
            email: 'deleted-user-1@anonymised.invalid',
            password: null,
            googleId: null,
            avatarUrl: null,
            refreshToken: null,
            refreshTokenId: null,
            tokenVersion: { increment: 1 },
          }),
        });
        expect(prisma.userAuthSession.updateMany).toHaveBeenCalledWith({
          where: { userId: 'user-1', revokedAt: null },
          data: { revokedAt: expect.any(Date) },
        });
        expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({
          where: { userId: 'user-1' },
        });
        // Orders and payments are kept, with the userId nulled.
        expect(prisma.order.updateMany).toHaveBeenCalledWith({
          where: { userId: 'user-1' },
          data: { userId: null },
        });
        expect(prisma.payment.updateMany).toHaveBeenCalledWith({
          where: { userId: 'user-1' },
          data: { userId: null },
        });
        expect(prisma.user.delete).not.toHaveBeenCalled();
        expect(transactions.published).toEqual([
          expect.objectContaining({
            type: 'user.anonymised',
            payload: { userId: 'user-1', hadHistory: true },
          }),
          expect.objectContaining({
            type: 'user.deleted',
            payload: { userId: 'user-1', rowRemoved: false },
          }),
        ]);
      },
    );

    it('anonymises in place when a restricted record (such as a voucher usage) blocks the delete, and publishes only the surviving run', async () => {
      prisma.user.delete.mockRejectedValue(foreignKeyError());

      await expect(service.deleteSingleAccount('user-1')).resolves.toBe(true);

      expect(transactions.published.map((e) => e.type)).toEqual([
        'user.anonymised',
        'user.deleted',
      ]);
      expect(transactions.published[1].payload).toEqual({
        userId: 'user-1',
        rowRemoved: false,
      });
      expect(prisma.order.updateMany).toHaveBeenCalled();
    });

    it('rethrows an unexpected failure so Temporal retries, publishing nothing', async () => {
      prisma.user.updateMany.mockRejectedValue(new Error('connection lost'));

      await expect(service.deleteSingleAccount('user-1')).rejects.toThrow(
        'connection lost',
      );
      expect(transactions.published).toEqual([]);
    });

    it('rethrows when a step after the claim fails, and rolls the events back', async () => {
      prisma.pushSubscription.deleteMany.mockRejectedValue(new Error('boom'));

      await expect(service.deleteSingleAccount('user-1')).rejects.toThrow(
        'boom',
      );
      expect(transactions.published).toEqual([]);
    });

    it('refuses to delete an admin account instead of reporting success', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...deactivated,
        role: ROLE.ADMIN,
      });

      await expect(service.deleteSingleAccount('user-1')).rejects.toThrow(
        ConflictException,
      );
      expect(transactions.published).toEqual([]);
    });
  });

  describe('state changes publish their fact in the same transaction', () => {
    const userRow = {
      id: 'user-1',
      email: 'ada@nuts.dev',
      firstName: 'Ada',
      lastName: 'Obi',
      phone: null,
      createdAt: new Date(),
      shippingAddresses: [],
    };

    it('deactivate publishes user.deactivated with the grace deadline', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        role: ROLE.USER,
        isActive: true,
      });

      const result = await service.deactivate('user-1');

      expect(transactions.published).toEqual([
        expect.objectContaining({
          type: 'user.deactivated',
          payload: {
            userId: 'user-1',
            deactivatedAt: expect.any(String),
            graceEndsAt: result.scheduledPermanentDeleteAt.toISOString(),
          },
        }),
      ]);
    });

    it('deactivate publishes nothing when the account changed underneath it', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        role: ROLE.USER,
        isActive: true,
      });
      prisma.user.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.deactivate('user-1')).rejects.toThrow(
        /changed before deactivation/,
      );
      expect(transactions.published).toEqual([]);
    });

    it('adminSuspend publishes user.suspended and revokes sessions in the transaction', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        role: ROLE.USER,
        isActive: true,
      });

      await service.adminSuspend('admin-1', 'user-1', {
        reason: 'spam',
      });

      expect(prisma.userAuthSession.updateMany).toHaveBeenCalled();
      expect(transactions.published).toEqual([
        expect.objectContaining({
          type: 'user.suspended',
          actor: { type: 'admin', id: 'admin-1' },
          payload: {
            userId: 'user-1',
            reason: 'spam',
            adminId: 'admin-1',
            suspendedUntil: null,
          },
        }),
      ]);
    });

    it('adminUnsuspend publishes user.reactivated via ADMIN', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        isActive: false,
        scheduledPermanentDeleteAt: null,
        deactivatedBy: 'admin-1',
        deactivationReason: 'spam',
      });
      prisma.user.update.mockResolvedValue(userRow);

      await service.adminUnsuspend('user-1');

      expect(transactions.published).toEqual([
        expect.objectContaining({
          type: 'user.reactivated',
          payload: { userId: 'user-1', via: 'ADMIN' },
        }),
      ]);
    });

    it('adminSoftDelete publishes user.deactivated and user.deletion_requested', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        role: ROLE.USER,
        isActive: true,
      });
      prisma.user.update.mockResolvedValue({});

      await service.adminSoftDelete('user-1', 'admin-1');

      expect(transactions.published.map((e) => [e.type, e.payload])).toEqual([
        [
          'user.deactivated',
          expect.objectContaining({ userId: 'user-1', adminId: 'admin-1' }),
        ],
        ['user.deletion_requested', { userId: 'user-1', requestedBy: 'ADMIN' }],
      ]);
    });

    it('update publishes user.profile_updated with field names only', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...userRow,
        isActive: true,
        scheduledPermanentDeleteAt: null,
      });
      prisma.user.update.mockResolvedValue({ ...userRow, firstName: 'Ade' });

      await service.update('user-1', { firstName: 'Ade' });

      expect(transactions.published).toEqual([
        expect.objectContaining({
          type: 'user.profile_updated',
          payload: { userId: 'user-1', fields: ['firstName'] },
        }),
      ]);
    });

    it('update publishes nothing when the write fails', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...userRow,
        isActive: true,
        scheduledPermanentDeleteAt: null,
      });
      prisma.user.update.mockRejectedValue(new Error('db down'));

      await expect(
        service.update('user-1', { firstName: 'Ade' }),
      ).rejects.toThrow('db down');
      expect(transactions.published).toEqual([]);
    });
  });
});
