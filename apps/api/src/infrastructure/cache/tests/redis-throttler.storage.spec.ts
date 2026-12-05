import { RedisThrottlerStorage } from '../redis-throttler.storage';

describe('RedisThrottlerStorage when Redis is unavailable', () => {
  it('counts per instance at once, without sending a command, when the connection is not ready', async () => {
    const redis = { status: 'reconnecting', eval: jest.fn() };
    const storage = new RedisThrottlerStorage(redis as never);

    const first = await storage.increment('ip-1', 60_000, 2, 60_000, 'default');
    const second = await storage.increment(
      'ip-1',
      60_000,
      2,
      60_000,
      'default',
    );
    const third = await storage.increment('ip-1', 60_000, 2, 60_000, 'default');

    expect(redis.eval).not.toHaveBeenCalled();
    expect(first.totalHits).toBe(1);
    expect(second.totalHits).toBe(2);
    expect(third.isBlocked).toBe(true);
  });

  it('uses the shared counter when the connection is ready', async () => {
    const redis = {
      status: 'ready',
      eval: jest.fn().mockResolvedValue([1, 60]),
    };
    const storage = new RedisThrottlerStorage(redis as never);

    const result = await storage.increment(
      'ip-2',
      60_000,
      5,
      60_000,
      'default',
    );

    expect(redis.eval).toHaveBeenCalledTimes(1);
    expect(result.totalHits).toBe(1);
    expect(result.isBlocked).toBe(false);
  });

  it('still falls back when a command fails on a connection that looked ready', async () => {
    const redis = {
      status: 'ready',
      eval: jest.fn().mockRejectedValue(new Error('timeout')),
    };
    const storage = new RedisThrottlerStorage(redis as never);

    const result = await storage.increment(
      'ip-3',
      60_000,
      5,
      60_000,
      'default',
    );

    expect(result.totalHits).toBe(1);
  });
});
