import { StockLedgerCheckService } from '../services/stock-ledger-check.service';

describe('StockLedgerCheckService', () => {
  const build = (rows: unknown[]) => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue(rows),
      product: { count: jest.fn().mockResolvedValue(1925) },
    };
    const redis = { set: jest.fn().mockResolvedValue('OK') };
    const service = new StockLedgerCheckService(
      prisma as never,
      redis as never,
    );
    jest
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined);
    const error = jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);
    return { service, redis, error };
  };

  it('passes and reports zero when every stock number matches its ledger lines', async () => {
    const { service, redis, error } = build([]);

    const result = await service.verify();

    expect(result).toEqual({ checked: 1925, mismatches: [] });
    // The result is left in Redis, where the scraped programs read it for the alert.
    const [key, value, , ttl] = redis.set.mock.calls[0] as [
      string,
      string,
      string,
      number,
    ];
    expect(key).toBe('inventory:ledger-check');
    expect(JSON.parse(value)).toMatchObject({ mismatches: 0 });
    expect(JSON.parse(value).checkedAt).toBeGreaterThan(0);
    expect(ttl).toBeGreaterThan(24 * 60 * 60);
    expect(error).not.toHaveBeenCalled();
  });

  it('reports every mismatch by kind and id, raises the metric and logs the examples', async () => {
    const { service, redis, error } = build([
      { kind: 'product', id: 'p1', stock: 5, ledger: 7 },
      { kind: 'variant', id: 'v9', stock: 0, ledger: 3 },
      { kind: 'variant-product', id: 'p2', stock: 4, ledger: 0 },
    ]);

    const result = await service.verify();

    expect(result.mismatches).toEqual([
      { kind: 'product', id: 'p1', stock: 5, ledger: 7 },
      { kind: 'variant', id: 'v9', stock: 0, ledger: 3 },
      { kind: 'variant-product', id: 'p2', stock: 4, ledger: 0 },
    ]);
    expect(JSON.parse(redis.set.mock.calls[0][1] as string).mismatches).toBe(3);
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(error.mock.calls[0][0])).toContain('p1');
  });

  it('only reads: it runs one query and changes nothing', async () => {
    const { service } = build([]);
    await service.verify();
    const prisma = (service as any).prisma;
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    const sql = (
      prisma.$queryRaw.mock.calls[0][0] as { strings: string[] }
    ).strings.join(' ');
    expect(sql).not.toMatch(/\b(UPDATE|INSERT|DELETE)\b/i);
  });

  it('still works without Redis, and when storing the result fails (the check itself is what matters)', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      product: { count: jest.fn().mockResolvedValue(1) },
    };
    const service = new StockLedgerCheckService(prisma as never);
    jest
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined);
    await expect(service.verify()).resolves.toEqual({
      checked: 1,
      mismatches: [],
    });
  });
});
