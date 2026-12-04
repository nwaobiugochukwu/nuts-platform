import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { BadRequestException } from '@nestjs/common';
import { DiscountCodeScope, DiscountCodeType, Prisma } from '@prisma/client';
import { DiscountCodeManagementService } from '../services/discount-code-management.service';

const D = (n: number | string) => new Prisma.Decimal(n);

describe('DiscountCodeManagementService', () => {
  const baseCode = {
    id: 'dc1',
    code: 'SAVE20',
    isActive: true,
    deletedAt: null,
    startsAt: null,
    expiresAt: null,
    usageLimit: null,
    usageCount: 0,
    perUserUsageLimit: null,
    minOrderAmount: D(10_000),
    maxDiscountAmount: null,
    type: DiscountCodeType.PERCENTAGE,
    value: D(20),
    scope: DiscountCodeScope.PLATFORM,
    vendorId: null as string | null,
    platformwide: false,
    applicableProductIds: [] as string[],
    applicableCategoryIds: ['shoes'],
    firstOrderOnly: false,
  };

  const make = (existing?: unknown, found?: unknown) => {
    const prisma = {
      discountCode: {
        findFirst: jest.fn().mockResolvedValue(found ?? null),
        findUnique: jest.fn().mockResolvedValue(existing),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    const runner = new FakeTransactionRunner(prisma);
    return {
      prisma,
      runner,
      service: new DiscountCodeManagementService(
        prisma as never,
        runner as never,
      ),
    };
  };

  describe('creating a code', () => {
    it('refuses a per-customer limit above the total limit', async () => {
      const { service, prisma } = make();

      await expect(
        service.create({
          code: 'INVALID',
          type: DiscountCodeType.PERCENTAGE,
          value: 10,
          usageLimit: 5,
          perUserUsageLimit: 10,
          platformwide: true,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.discountCode.create).not.toHaveBeenCalled();
    });

    it('refuses a percentage above 100', async () => {
      const { service, prisma } = make();

      await expect(
        service.create({
          code: 'OVER100',
          type: DiscountCodeType.PERCENTAGE,
          value: 150,
          platformwide: true,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.discountCode.create).not.toHaveBeenCalled();
    });
  });

  describe('updating a code', () => {
    it('changing only the value cannot push a percentage above 100', async () => {
      const { service } = make({
        ...baseCode,
        type: DiscountCodeType.PERCENTAGE,
        value: D(20),
      });

      await expect(
        service.update('dc1', { value: 150 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('switching a fixed code to a percentage re-checks the stored value', async () => {
      const { service } = make({
        ...baseCode,
        type: DiscountCodeType.FIXED,
        value: D(5000),
      });

      await expect(
        service.update('dc1', { type: DiscountCodeType.PERCENTAGE }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses an expiry before the start date', async () => {
      const { service } = make({ ...baseCode });

      await expect(
        service.update('dc1', {
          startsAt: '2030-01-10T00:00:00.000Z',
          expiresAt: '2030-01-01T00:00:00.000Z',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('the facts it publishes, in the transaction that changes the code', () => {
    const row = {
      id: 'dc1',
      code: 'SAVE20',
      scope: DiscountCodeScope.PLATFORM,
      vendorId: null as string | null,
    };
    const types = (runner: FakeTransactionRunner) =>
      runner.published.map((event) => event.type);

    it('create publishes discount.created with ids and no values', async () => {
      const { service, prisma, runner } = make();
      prisma.discountCode.create.mockResolvedValue({ ...baseCode, ...row });

      await service.create({
        code: 'save20',
        type: DiscountCodeType.PERCENTAGE,
        value: 20,
        platformwide: true,
      });

      expect(runner.runs).toEqual(['discount.create']);
      expect(runner.published).toEqual([
        {
          type: 'discount.created',
          aggregate: { type: 'discount', id: 'dc1' },
          payload: { discountId: 'dc1', code: 'SAVE20', scope: 'PLATFORM' },
        },
      ]);
    });

    it('a create that fails publishes nothing', async () => {
      const { service, prisma, runner } = make();
      runner.discardOnRollback = true;
      prisma.discountCode.create.mockRejectedValue(new Error('db down'));

      await expect(
        service.create({
          code: 'save20',
          type: DiscountCodeType.PERCENTAGE,
          value: 20,
          platformwide: true,
        }),
      ).rejects.toThrow('db down');
      expect(runner.published).toEqual([]);
    });

    it('update publishes discount.updated with the changed field names, and activated when it switches on', async () => {
      const { service, prisma, runner } = make({
        ...baseCode,
        isActive: false,
      });
      prisma.discountCode.update.mockResolvedValue({
        ...baseCode,
        ...row,
        vendorId: 'v1',
        isActive: true,
      });

      await service.update('dc1', { isActive: true, value: 25 });

      expect(types(runner)).toEqual(['discount.updated', 'discount.activated']);
      expect(runner.published[0].payload).toEqual({
        discountId: 'dc1',
        code: 'SAVE20',
        scope: 'PLATFORM',
        vendorId: 'v1',
        changedFields: ['isActive', 'value'],
      });
    });

    it('update that leaves the switch alone announces only the update', async () => {
      const { service, prisma, runner } = make({ ...baseCode });
      prisma.discountCode.update.mockResolvedValue({ ...baseCode, ...row });

      await service.update('dc1', { isActive: true, value: 25 });

      expect(types(runner)).toEqual(['discount.updated']);
    });

    it('deactivate, reactivate and remove each publish their fact', async () => {
      const { service, prisma, runner } = make(undefined, {
        ...row,
        usageCount: 0,
      });
      prisma.discountCode.update.mockResolvedValue({});

      await service.deactivate('dc1', undefined, true);
      await service.reactivate('dc1', undefined, true);
      await service.remove('dc1', undefined, true);

      expect(types(runner)).toEqual([
        'discount.deactivated',
        'discount.activated',
        'discount.deleted',
      ]);
      expect(runner.published[2].payload).toEqual({
        discountId: 'dc1',
        code: 'SAVE20',
        scope: 'PLATFORM',
      });
    });

    it('a used code cannot be deleted, and nothing is published', async () => {
      const { service, runner } = make(undefined, { ...row, usageCount: 3 });

      await expect(
        service.remove('dc1', undefined, true),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(runner.published).toEqual([]);
    });
  });

  describe('deactivating a code', () => {
    it('a non-admin without a vendor id can never fall through to an unscoped query', async () => {
      const { service, prisma } = make();

      await expect(
        service.deactivate('dc1', undefined, false),
      ).rejects.toThrow();
      expect(prisma.discountCode.findFirst).not.toHaveBeenCalled();
    });
  });
});
