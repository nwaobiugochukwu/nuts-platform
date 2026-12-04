import { LOW_STOCK } from '@api/common/constants';
import { VendorAnalyticsService } from '../services/vendor-analytics.service';

/**
 * The analytics count of low-stock products follows the one platform rule
 * (`modules/products/utils/low-stock.util.ts`): 0 < stock <= the product's own threshold, or the
 * platform default when it has none. A variant uses its product's threshold.
 */
describe('VendorAnalyticsService low-stock counts', () => {
  const build = (
    products: Array<{ stock: number; lowStockThreshold: number | null }>,
    variantProducts: Array<{
      lowStockThreshold: number | null;
      variants: Array<{ stock: number }>;
    }> = [],
  ) => {
    const prisma = {
      product: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn((args: { where: { hasVariants: boolean } }) =>
          Promise.resolve(args.where.hasVariants ? variantProducts : products),
        ),
      },
      productVariant: { count: jest.fn().mockResolvedValue(0) },
      order: {
        groupBy: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      orderItem: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { totalPrice: null } }),
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const engagement = { getSummary: jest.fn().mockResolvedValue({}) };
    return new VendorAnalyticsService(prisma as never, engagement as never);
  };

  const lowStockOf = async (service: VendorAnalyticsService) =>
    (await service.getAnalytics('v1', {})).lowStockProducts;

  const T = LOW_STOCK.THRESHOLD;

  it('counts a product at the threshold (inclusive) and not one above it or empty', async () => {
    const service = build([
      { stock: T, lowStockThreshold: null },
      { stock: T + 1, lowStockThreshold: null },
      { stock: 1, lowStockThreshold: null },
    ]);
    expect(await lowStockOf(service)).toBe(2);
  });

  it("uses each product's own threshold instead of a hardcoded number", async () => {
    const service = build([
      { stock: 10, lowStockThreshold: 10 }, // low for its own threshold
      { stock: 10, lowStockThreshold: 5 }, // not low
      { stock: 3, lowStockThreshold: 2 }, // not low
    ]);
    expect(await lowStockOf(service)).toBe(1);
  });

  it("judges variant products by their product's threshold", async () => {
    const service = build(
      [],
      [
        { lowStockThreshold: 10, variants: [{ stock: 9 }, { stock: 50 }] },
        { lowStockThreshold: 5, variants: [{ stock: 9 }] },
        { lowStockThreshold: 5, variants: [{ stock: 0 }, { stock: 40 }] },
      ],
    );
    expect(await lowStockOf(service)).toBe(1);
  });
});
