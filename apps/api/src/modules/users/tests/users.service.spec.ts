import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, ROLE } from '@prisma/client';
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
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        delete: jest.fn().mockResolvedValue({ id: 'user-1' }),
      },
      order: { findFirst: jest.fn().mockResolvedValue(null) },
      cart: { findFirst: jest.fn().mockResolvedValue(null) },
      payment: { findFirst: jest.fn().mockResolvedValue(null) },
      walletTransaction: { count: jest.fn().mockResolvedValue(0) },
      userWallet: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    cache = { del: jest.fn().mockResolvedValue(undefined) };
    service = new UsersService(
      prisma,
      { get: jest.fn() } as never,
      cache as never,
      { log: jest.fn() } as never,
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
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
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
    });
  });
});
