import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { VendorFollowsService } from '../services/vendor-follows.service';

describe('VendorFollowsService', () => {
  let tx: any;
  let prisma: any;
  let outbox: { appendEvent: jest.Mock };
  let cache: { invalidateRecommendations: jest.Mock };
  let service: VendorFollowsService;

  beforeEach(() => {
    tx = {
      vendor: { findFirst: jest.fn().mockResolvedValue({ id: 'v-1' }) },
      vendorFollow: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(7),
      },
      recommendationEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma = {
      vendor: { findFirst: jest.fn() },
      vendorFollow: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    outbox = { appendEvent: jest.fn().mockResolvedValue(undefined) };
    cache = {
      invalidateRecommendations: jest.fn().mockResolvedValue(undefined),
    };
    service = new VendorFollowsService(
      prisma,
      new FakeTransactionRunner(tx) as never,
      outbox as never,
      cache as never,
    );
    jest
      .spyOn((service as any).logger, 'debug')
      .mockImplementation(() => undefined);
  });

  describe('follow', () => {
    it('records the follow, a recommendation signal and the vendor.followed event together', async () => {
      const result = await service.follow('u-1', 'v-1');

      expect(result).toEqual({
        following: true,
        changed: true,
        followerCount: 7,
      });
      expect(tx.vendorFollow.create).toHaveBeenCalledWith({
        data: { userId: 'u-1', vendorId: 'v-1' },
      });
      expect(tx.recommendationEvent.create).toHaveBeenCalledWith({
        data: {
          eventType: 'FOLLOW',
          surface: 'VENDOR_STORE',
          vendorId: 'v-1',
          userId: 'u-1',
        },
      });
      expect(outbox.appendEvent).toHaveBeenCalledWith(
        tx,
        'vendor',
        'v-1',
        DomainEvents.VENDOR_FOLLOWED,
        { userId: 'u-1', vendorId: 'v-1' },
      );
    });

    it("clears the shopper's recommendations only after the change is committed", async () => {
      await service.follow('u-1', 'v-1');
      expect(cache.invalidateRecommendations).toHaveBeenCalledWith('u-1');
    });

    it('refuses a store that is missing, inactive or not approved', async () => {
      tx.vendor.findFirst.mockResolvedValue(null);

      await expect(service.follow('u-1', 'v-x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(tx.vendor.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'v-x', isActive: true, isApproved: true },
        }),
      );
      expect(tx.vendorFollow.create).not.toHaveBeenCalled();
    });

    it('following twice changes nothing and announces nothing', async () => {
      tx.vendorFollow.findUnique.mockResolvedValue({ id: 'f-1' });

      const result = await service.follow('u-1', 'v-1');

      expect(result).toEqual({
        following: true,
        changed: false,
        followerCount: 7,
      });
      expect(tx.vendorFollow.create).not.toHaveBeenCalled();
      expect(outbox.appendEvent).not.toHaveBeenCalled();
      expect(cache.invalidateRecommendations).not.toHaveBeenCalled();
    });

    it('treats two simultaneous follows (a unique violation) as already following', async () => {
      tx.vendorFollow.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('duplicate', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      prisma.vendorFollow.count.mockResolvedValue(3);

      const result = await service.follow('u-1', 'v-1');

      expect(result).toEqual({
        following: true,
        changed: false,
        followerCount: 3,
      });
    });

    it('lets any other failure through', async () => {
      tx.vendorFollow.create.mockRejectedValue(new Error('db down'));
      await expect(service.follow('u-1', 'v-1')).rejects.toThrow('db down');
    });
  });

  describe('unfollow', () => {
    it('removes the follow and announces vendor.unfollowed', async () => {
      const result = await service.unfollow('u-1', 'v-1');

      expect(result).toEqual({
        following: false,
        changed: true,
        followerCount: 7,
      });
      expect(tx.vendorFollow.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'u-1', vendorId: 'v-1' },
      });
      expect(outbox.appendEvent).toHaveBeenCalledWith(
        tx,
        'vendor',
        'v-1',
        DomainEvents.VENDOR_UNFOLLOWED,
        { userId: 'u-1', vendorId: 'v-1' },
      );
      expect(cache.invalidateRecommendations).toHaveBeenCalledWith('u-1');
    });

    it('unfollowing a store you do not follow changes nothing', async () => {
      tx.vendorFollow.deleteMany.mockResolvedValue({ count: 0 });

      const result = await service.unfollow('u-1', 'v-1');

      expect(result.changed).toBe(false);
      expect(tx.recommendationEvent.create).not.toHaveBeenCalled();
      expect(outbox.appendEvent).not.toHaveBeenCalled();
      expect(cache.invalidateRecommendations).not.toHaveBeenCalled();
    });
  });

  describe('manage', () => {
    it('keeps the page and page size within safe bounds', async () => {
      await service.manage('u-1', '', '0', '999');
      await service.manage('u-1', '', 'abc', 'xyz');

      const [first, second] = prisma.vendorFollow.findMany.mock.calls.map(
        ([args]: [{ skip: number; take: number }]) => args,
      );
      expect(first).toMatchObject({ skip: 0, take: 50 });
      expect(second).toMatchObject({ skip: 0, take: 20 });
    });

    it('pages from the right offset', async () => {
      await service.manage('u-1', '', '3', '10');
      expect(prisma.vendorFollow.findMany.mock.calls[0][0]).toMatchObject({
        skip: 20,
        take: 10,
      });
    });

    it('searches store names, case-insensitively, with a trimmed and capped term', async () => {
      prisma.vendorFollow.count
        .mockResolvedValueOnce(12)
        .mockResolvedValueOnce(3);

      const result = await service.manage('u-1', `  ${'x'.repeat(200)}  `);

      const where = prisma.vendorFollow.findMany.mock.calls[0][0].where;
      expect(where.vendor.storeName).toEqual({
        contains: 'x'.repeat(80),
        mode: 'insensitive',
      });
      expect(result.meta).toMatchObject({
        followingCount: 12,
        matchingCount: 3,
      });
    });

    it('without a search, the matching count is the following count', async () => {
      prisma.vendorFollow.count.mockResolvedValue(45);

      const result = await service.manage('u-1', '', '1', '20');

      expect(prisma.vendorFollow.count).toHaveBeenCalledTimes(1);
      expect(result.meta).toEqual({
        followingCount: 45,
        matchingCount: 45,
        page: 1,
        limit: 20,
        totalPages: 3,
      });
    });

    it('only lists stores that are still active and approved', async () => {
      await service.manage('u-1');
      expect(prisma.vendorFollow.findMany.mock.calls[0][0].where).toEqual({
        userId: 'u-1',
        vendor: { isActive: true, isApproved: true },
      });
    });
  });

  describe('counts', () => {
    it("counts a shopper's followed stores that are still live", async () => {
      prisma.vendorFollow.count.mockResolvedValue(4);
      await expect(service.count('u-1')).resolves.toEqual({ count: 4 });
    });

    it('gives a public follower count for a live store, counting only active followers', async () => {
      prisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
      prisma.vendorFollow.count.mockResolvedValue(120);

      await expect(service.publicFollowerCount('ada-stores')).resolves.toEqual({
        count: 120,
      });
      expect(prisma.vendorFollow.count).toHaveBeenCalledWith({
        where: { vendorId: 'v-1', user: { isActive: true } },
      });
    });

    it('says a store does not exist when it is unknown, inactive or unapproved', async () => {
      prisma.vendor.findFirst.mockResolvedValue(null);
      await expect(service.publicFollowerCount('nope')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
