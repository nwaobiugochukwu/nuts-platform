import { NotFoundException } from '@nestjs/common';
import { UserDataExportService } from '../services/user-data-export.service';

describe('UserDataExportService', () => {
  const build = (user: unknown) => {
    const rows = () => jest.fn().mockResolvedValue([]);
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      shippingAddress: { findMany: rows() },
      order: { findMany: rows() },
      review: { findMany: rows() },
      wishlistItem: { findMany: rows() },
      vendorFollow: { findMany: rows() },
      searchQuery: { findMany: rows() },
      userWallet: { findUnique: jest.fn().mockResolvedValue(null) },
      referralCode: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    return { prisma, service: new UserDataExportService(prisma as never) };
  };

  it('never selects credentials or session secrets', async () => {
    const { prisma, service } = build({ id: 'u1', email: 'a@b.test' });
    await service.exportFor('u1');
    const select = prisma.user.findUnique.mock.calls[0][0].select;
    for (const secret of [
      'password',
      'refreshToken',
      'refreshTokenId',
      'tokenVersion',
    ]) {
      expect(select).not.toHaveProperty(secret);
    }
  });

  it('only reads rows belonging to the requesting user', async () => {
    const { prisma, service } = build({ id: 'u1' });
    const result = await service.exportFor('u1');
    expect(prisma.order.findMany.mock.calls[0][0].where).toEqual({
      userId: 'u1',
    });
    expect(result).toMatchObject({ profile: { id: 'u1' }, orders: [] });
  });

  it('rejects an unknown user', async () => {
    const { service } = build(null);
    await expect(service.exportFor('x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
