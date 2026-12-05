import {
  AFFINITY_CONFIDENCE,
  AFFINITY_SHRINKAGE,
  AFFINITY_TOP_PER_PRODUCT,
  ProductAffinityService,
} from '../services/product-affinity.service';

describe('ProductAffinityService', () => {
  let prisma: {
    productAffinity: { findMany: jest.Mock; groupBy: jest.Mock };
    $executeRaw: jest.Mock;
  };
  let service: ProductAffinityService;

  beforeEach(() => {
    prisma = {
      productAffinity: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      $executeRaw: jest
        .fn()
        .mockResolvedValueOnce(120)
        .mockResolvedValueOnce(7),
    };
    service = new ProductAffinityService(prisma as never);
    jest
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined);
  });

  describe('relatedTo', () => {
    it('reads the strongest partners of a product from the table, in score order', async () => {
      prisma.productAffinity.findMany.mockResolvedValue([
        { otherProductId: 'b', score: 0.8, pairCount: 9 },
        { otherProductId: 'c', score: 0.3, pairCount: 2 },
      ]);

      const partners = await service.relatedTo('a', 40);

      expect(partners).toEqual([
        { productId: 'b', score: 0.8, pairCount: 9 },
        { productId: 'c', score: 0.3, pairCount: 2 },
      ]);
      expect(prisma.productAffinity.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { productId: 'a' },
          orderBy: [{ score: 'desc' }, { otherProductId: 'asc' }],
          take: 40,
        }),
      );
    });
  });

  describe('forSeeds', () => {
    it('does not query at all without seeds', async () => {
      await expect(service.forSeeds([], [])).resolves.toEqual([]);
      expect(prisma.productAffinity.groupBy).not.toHaveBeenCalled();
    });

    it('leaves out the products it is told to, and only filters when there is something to leave out', async () => {
      await service.forSeeds(['a'], ['x', 'y']);
      await service.forSeeds(['a'], []);

      const [first, second] = prisma.productAffinity.groupBy.mock.calls.map(
        (call) => (call[0] as { where: Record<string, unknown> }).where,
      );
      expect(first).toEqual({
        productId: { in: ['a'] },
        otherProductId: { notIn: ['x', 'y'] },
      });
      expect(second).toEqual({ productId: { in: ['a'] } });
    });

    it('scores a product that goes with several of the purchases a little higher, never above 1', async () => {
      prisma.productAffinity.groupBy.mockResolvedValue([
        {
          otherProductId: 'one',
          _max: { score: 0.5 },
          _sum: { pairCount: 3 },
          _count: { _all: 1 },
        },
        {
          otherProductId: 'three',
          _max: { score: 0.5 },
          _sum: { pairCount: 9 },
          _count: { _all: 3 },
        },
        {
          otherProductId: 'capped',
          _max: { score: 0.95 },
          _sum: { pairCount: 20 },
          _count: { _all: 4 },
        },
      ]);

      const partners = await service.forSeeds(['a', 'b', 'c'], []);
      const byId = Object.fromEntries(
        partners.map((p) => [p.productId, p.score]),
      );

      expect(byId.one).toBeCloseTo(0.5);
      expect(byId.three).toBeCloseTo(0.7);
      expect(byId.capped).toBe(1);
    });
  });

  describe('rebuild', () => {
    it('upserts every pair and then removes what this pass did not touch, and says how many of each', async () => {
      const result = await service.rebuild();

      expect(result).toEqual({ pairs: 120, removed: 7 });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
      const upsert = prisma.$executeRaw.mock.calls[0][0] as {
        strings: string[];
        values: unknown[];
      };
      const sql = upsert.strings.join('?');
      expect(sql).toContain("o.status = 'DELIVERED'");
      expect(sql).toContain('ON CONFLICT (product_id, other_product_id)');
      expect(sql).toContain(
        'GROUP BY "orderId"'.replace('GROUP BY ', 'GROUP BY '),
      );
      expect(upsert.values).toEqual(
        expect.arrayContaining([
          AFFINITY_TOP_PER_PRODUCT,
          AFFINITY_SHRINKAGE,
          AFFINITY_CONFIDENCE,
        ]),
      );
      const cleanup = (
        prisma.$executeRaw.mock.calls[1][0] as { strings: string[] }
      ).strings.join('?');
      expect(cleanup).toContain(
        'DELETE FROM product_affinity WHERE updated_at <',
      );
    });

    it('stamps both statements with the same moment, so only stale rows are removed', async () => {
      await service.rebuild();

      const stampOf = (call: number) =>
        (
          prisma.$executeRaw.mock.calls[call][0] as { values: unknown[] }
        ).values.filter((v) => v instanceof Date);
      const upsertStamps = stampOf(0);
      const cleanupStamps = stampOf(1);
      expect(new Set(upsertStamps.map((d) => d.getTime())).size).toBe(1);
      expect(cleanupStamps[0].getTime()).toBe(upsertStamps[0].getTime());
    });
  });
});
