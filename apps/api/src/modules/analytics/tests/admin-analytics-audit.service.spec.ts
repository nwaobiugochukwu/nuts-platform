import { AdminAnalyticsAuditService } from '../services/admin-analytics-audit.service';

describe('AdminAnalyticsAuditService', () => {
  const start = new Date('2026-11-01T00:00:00Z');
  const end = new Date('2026-11-02T12:00:00Z');

  const build = (queries: unknown[][]) => {
    const prisma = {
      $queryRaw: jest.fn(),
      auditLog: { groupBy: jest.fn() },
    };
    // The service issues three raw queries in order: totals, top admins, daily trend.
    for (const rows of queries) prisma.$queryRaw.mockResolvedValueOnce(rows);
    return { prisma, service: new AdminAnalyticsAuditService(prisma as never) };
  };

  it('summarises admin activity for a period', async () => {
    const { prisma, service } = build([
      [{ total_actions: BigInt(40), unique_admins: BigInt(3) }],
      [
        { admin_id: 'a-1', email: 'ada@nuts.test', action_count: BigInt(25) },
        { admin_id: 'a-2', email: null, action_count: BigInt(15) },
      ],
      [{ date: '2026-11-01', count: BigInt(30) }],
    ]);
    prisma.auditLog.groupBy.mockResolvedValue([
      { action: 'UPDATE_ORDER', _count: { action: 30 } },
      { action: 'DELETE_PRODUCT', _count: { action: 10 } },
    ]);

    const result = await service.getActivityAnalytics(start, end);

    expect(result).toEqual({
      totalActions: 40,
      uniqueAdmins: 3,
      actionBreakdown: { UPDATE_ORDER: 30, DELETE_PRODUCT: 10 },
      topAdmins: [
        { adminId: 'a-1', email: 'ada@nuts.test', actionCount: 25 },
        // An admin whose address is unknown is still listed, not dropped.
        { adminId: 'a-2', email: 'Unknown', actionCount: 15 },
      ],
      activityTrend: [
        { date: '2026-11-01', value: 30 },
        { date: '2026-11-02', value: 0 },
      ],
    });
  });

  it('asks only for the period requested', async () => {
    const { prisma, service } = build([
      [{ total_actions: BigInt(0), unique_admins: BigInt(0) }],
      [],
      [],
    ]);
    prisma.auditLog.groupBy.mockResolvedValue([]);

    await service.getActivityAnalytics(start, end);

    expect(prisma.auditLog.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { createdAt: { gte: start, lte: end } },
      }),
    );
  });

  it('reports an empty period as zeros with a full run of empty days', async () => {
    const { prisma, service } = build([
      [{ total_actions: BigInt(0), unique_admins: BigInt(0) }],
      [],
      [],
    ]);
    prisma.auditLog.groupBy.mockResolvedValue([]);

    const result = await service.getActivityAnalytics(start, end);

    expect(result).toMatchObject({
      totalActions: 0,
      uniqueAdmins: 0,
      actionBreakdown: {},
      topAdmins: [],
    });
    expect(result.activityTrend).toEqual([
      { date: '2026-11-01', value: 0 },
      { date: '2026-11-02', value: 0 },
    ]);
  });
});
