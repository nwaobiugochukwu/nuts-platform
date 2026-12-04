import { OrderStatus, PaymentStatus } from '@prisma/client';
import { AdminAnalyticsRevenueService } from '../services/admin-analytics-revenue.service';

describe('AdminAnalyticsRevenueService', () => {
  let prisma: {
    order: {
      groupBy: jest.Mock;
      aggregate: jest.Mock;
      count: jest.Mock;
    };
    $queryRaw: jest.Mock;
  };
  let service: AdminAnalyticsRevenueService;

  beforeEach(() => {
    prisma = {
      order: {
        groupBy: jest.fn(),
        aggregate: jest.fn(),
        count: jest.fn(),
      },
      $queryRaw: jest.fn(),
    };
    service = new AdminAnalyticsRevenueService(prisma as never);
  });

  describe('what counts as revenue', () => {
    const revenueWhere = {
      status: { not: OrderStatus.CANCELLED },
      payment: {
        is: {
          status: {
            in: [
              PaymentStatus.SUCCESS,
              PaymentStatus.REFUND_PENDING,
              PaymentStatus.REFUNDED,
            ],
          },
        },
      },
    };

    it('total revenue sums paid, non-cancelled orders and reads a Decimal as a number', async () => {
      prisma.order.aggregate.mockResolvedValue({
        _sum: { finalAmount: '12500.50' },
      });

      await expect(service.getTotalRevenue()).resolves.toBe(12500.5);
      expect(prisma.order.aggregate).toHaveBeenCalledWith({
        _sum: { finalAmount: true },
        where: revenueWhere,
      });
    });

    it('is 0, not NaN, when there are no orders', async () => {
      prisma.order.aggregate.mockResolvedValue({
        _sum: { finalAmount: null },
      });

      await expect(service.getTotalRevenue()).resolves.toBe(0);
    });

    it('limits period revenue to the dates asked for', async () => {
      prisma.order.aggregate.mockResolvedValue({ _sum: { finalAmount: 10 } });
      const start = new Date('2026-11-01T00:00:00Z');
      const end = new Date('2026-11-30T23:59:59Z');

      await service.getRevenueInPeriod(start, end);

      expect(prisma.order.aggregate).toHaveBeenCalledWith({
        _sum: { finalAmount: true },
        where: { ...revenueWhere, createdAt: { gte: start, lte: end } },
      });
    });
  });

  describe('getAverageOrderValue', () => {
    it('averages over all paid orders when no dates are given', async () => {
      prisma.order.aggregate.mockResolvedValue({ _avg: { finalAmount: 4200 } });

      await expect(service.getAverageOrderValue()).resolves.toBe(4200);
      expect(prisma.order.aggregate.mock.calls[0][0].where).not.toHaveProperty(
        'createdAt',
      );
    });

    it('applies only the bound that was given', async () => {
      prisma.order.aggregate.mockResolvedValue({ _avg: { finalAmount: null } });
      const start = new Date('2026-11-01T00:00:00Z');

      await expect(service.getAverageOrderValue(start)).resolves.toBe(0);
      expect(prisma.order.aggregate.mock.calls[0][0].where.createdAt).toEqual({
        gte: start,
      });
    });
  });

  it('reports the number of orders in each status', async () => {
    prisma.order.groupBy.mockResolvedValue([
      { status: 'PENDING', _count: { status: 3 } },
      { status: 'DELIVERED', _count: { status: 9 } },
    ]);

    await expect(service.getOrderStatusCounts()).resolves.toEqual([
      { status: 'PENDING', count: 3 },
      { status: 'DELIVERED', count: 9 },
    ]);
  });

  describe('daily trends', () => {
    const start = new Date('2026-11-01T00:00:00Z');
    const end = new Date('2026-11-03T12:00:00Z');

    it('fills days with no sales with 0 so the chart has no gaps', async () => {
      prisma.$queryRaw.mockResolvedValue([
        { date: '2026-11-01', total: '1000.00' },
        { date: '2026-11-03', total: '250.50' },
      ]);

      const trend = await service.getRevenueTrend(start, end);

      expect(trend).toEqual([
        { date: '2026-11-01', value: 1000 },
        { date: '2026-11-02', value: 0 },
        { date: '2026-11-03', value: 250.5 },
      ]);
    });

    it('turns database counts (BigInt) into plain numbers', async () => {
      prisma.$queryRaw.mockResolvedValue([
        { date: '2026-11-02', count: BigInt(7) },
      ]);

      const trend = await service.getOrderTrend(start, end);

      expect(trend.find((p) => p.date === '2026-11-02')?.value).toBe(7);
      expect(trend.map((p) => p.date)).toEqual([
        '2026-11-01',
        '2026-11-02',
        '2026-11-03',
      ]);
    });
  });
});
