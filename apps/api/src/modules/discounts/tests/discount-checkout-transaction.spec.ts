import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { DiscountCodeScope, DiscountCodeType, Prisma } from '@prisma/client';

import { DiscountCodeService } from '../services/discount-code.service';
import type { DiscountLineItem } from '../utils/discount-eligibility.util';

const D = (n: number | string) => new Prisma.Decimal(n);

const offer = (over: Record<string, unknown>) => ({
  id: String(over.code),
  code: String(over.code),
  description: null as string | null,
  type: DiscountCodeType.PERCENTAGE,
  value: D(10),
  maxDiscountAmount: null,
  minOrderAmount: D(0),
  minQuantity: null as number | null,
  usageLimit: null as number | null,
  usageCount: 0,
  perUserUsageLimit: null as number | null,
  isActive: true,
  deletedAt: null,
  startsAt: null,
  expiresAt: null,
  firstOrderOnly: false,
  stackable: false,
  autoApply: false,
  scope: DiscountCodeScope.PLATFORM,
  vendorId: null as string | null,
  platformwide: true,
  applicableProductIds: [] as string[],
  applicableCategoryIds: [] as string[],
  ...over,
});

const lines: DiscountLineItem[] = [
  {
    productId: 'a1',
    vendorId: 'vA',
    categoryIds: ['c1'],
    lineTotal: D(10_000),
    quantity: 1,
  },
];

/**
 * Checkout holds a pooled connection for its whole transaction. A discount read that goes through the
 * normal client instead of the transaction's needs a second connection, and enough concurrent checkouts
 * then wait on each other for the last connections until they time out. This stands in for the normal
 * client and fails the moment anything touches it.
 */
const poisonedClient = () =>
  new Proxy(
    {},
    {
      get(_target, property) {
        throw new Error(
          `the normal Prisma client was used (${String(property)}) inside the checkout transaction`,
        );
      },
    },
  );

function transactionClient(rows: Array<ReturnType<typeof offer>>) {
  const byCode = new Map(rows.map((row) => [row.code, row]));
  return {
    discountCode: {
      findFirst: jest
        .fn()
        .mockImplementation(({ where }: { where: { code: string } }) =>
          Promise.resolve(byCode.get(where.code) ?? null),
        ),
      findMany: jest
        .fn()
        .mockResolvedValue(rows.filter((row) => row.autoApply === true)),
      count: jest
        .fn()
        .mockResolvedValue(rows.filter((row) => row.autoApply).length),
    },
    discountCodeClaim: { count: jest.fn().mockResolvedValue(0) },
    discountCodeUserUsage: { findUnique: jest.fn().mockResolvedValue(null) },
    order: { count: jest.fn().mockResolvedValue(0) },
  };
}

/** A cache that always misses, so the automatic-discount existence check runs its database count. */
const missingCache = () => ({
  wrap: jest.fn(
    async (_key: string, _ttl: number, load: () => Promise<unknown>) => load(),
  ),
});

describe('discounts inside the checkout transaction', () => {
  it('reads a code, its limits and the shopper’s history only through the transaction client', async () => {
    const code = offer({
      code: 'SAVE10',
      usageLimit: 100,
      perUserUsageLimit: 2,
      firstOrderOnly: true,
    });
    const tx = transactionClient([code]);
    const service = new DiscountCodeService(
      poisonedClient() as never,
      new FakeTransactionRunner() as never,
    );

    const result = await service.resolveVoucherStack(['SAVE10'], 'u1', lines, {
      strict: true,
      db: tx as never,
    });

    expect(result.applied.map((a) => a.discount.code)).toEqual(['SAVE10']);
    expect(tx.discountCode.findFirst).toHaveBeenCalled();
    expect(tx.discountCodeClaim.count).toHaveBeenCalled();
    expect(tx.discountCodeUserUsage.findUnique).toHaveBeenCalled();
    expect(tx.order.count).toHaveBeenCalled();
  });

  it('finds and checks automatic discounts only through the transaction client', async () => {
    const auto = offer({ code: 'AUTO-1', autoApply: true, usageLimit: 50 });
    const tx = transactionClient([auto]);
    const cache = missingCache();
    const service = new DiscountCodeService(
      poisonedClient() as never,
      new FakeTransactionRunner() as never,
      cache as never,
    );

    const result = await service.resolveVoucherStack([], 'u1', lines, {
      strict: true,
      includeAutomatic: true,
      db: tx as never,
    });

    expect(result.applied.map((a) => a.discount.code)).toEqual(['AUTO-1']);
    expect(tx.discountCode.count).toHaveBeenCalled();
    expect(tx.discountCode.findMany).toHaveBeenCalled();
    expect(tx.discountCode.findFirst).toHaveBeenCalled();
  });

  it('combines a code with an automatic offer, still without touching the normal client', async () => {
    const code = offer({ code: 'SAVE5', value: D(5), stackable: true });
    const auto = offer({
      code: 'AUTO-1',
      autoApply: true,
      value: D(10),
      stackable: true,
    });
    const tx = transactionClient([code, auto]);
    const service = new DiscountCodeService(
      poisonedClient() as never,
      new FakeTransactionRunner() as never,
      missingCache() as never,
    );

    const result = await service.resolveVoucherStack(['SAVE5'], 'u1', lines, {
      strict: true,
      includeAutomatic: true,
      db: tx as never,
    });

    expect(result.totalDiscount.toNumber()).toBeGreaterThan(0);
  });

  it('still uses the normal client for a cart preview, where there is no transaction', async () => {
    const code = offer({ code: 'SAVE10' });
    const prisma = transactionClient([code]);
    const service = new DiscountCodeService(
      prisma as never,
      new FakeTransactionRunner() as never,
    );

    await service.resolveVoucherStack(['SAVE10'], 'u1', lines, {
      strict: true,
    });

    expect(prisma.discountCode.findFirst).toHaveBeenCalled();
  });

  it('proves the guard itself works: reading through the normal client fails the test', async () => {
    const service = new DiscountCodeService(
      poisonedClient() as never,
      new FakeTransactionRunner() as never,
    );

    await expect(
      service.resolveVoucherStack(['SAVE10'], 'u1', lines, { strict: true }),
    ).rejects.toThrow(/normal Prisma client was used/);
  });
});
