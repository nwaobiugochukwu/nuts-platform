import { EventsHeartbeatService } from '../events-heartbeat.service';
import { HeartbeatWatchdogService } from '../heartbeat-watchdog.service';
import {
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_STALE_SECONDS,
  HeartbeatService,
  STARTUP_GRACE_MS,
  evaluateBackground,
  stateFromAge,
} from '../heartbeat.service';
import { WorkflowsHeartbeatService } from '../workflows-heartbeat.service';

describe('stateFromAge', () => {
  it('is missing without a heartbeat, stale when old, up when recent', () => {
    expect(stateFromAge(null)).toBe('missing');
    expect(stateFromAge(HEARTBEAT_STALE_SECONDS + 1)).toBe('stale');
    expect(stateFromAge(10)).toBe('up');
  });
});

describe('evaluateBackground', () => {
  const healthyQueues = [
    { queue: 'q.nuts.emails', consumers: 1 },
    { queue: 'q.nuts.dlq', consumers: 0 },
  ];

  it('is ok when both programs beat and every work queue has a consumer', () => {
    const status = evaluateBackground({
      ages: { events: 5, workflows: 4 },
      queueStats: healthyQueues,
    });
    expect(status.ok).toBe(true);
    expect(status.problems).toEqual([]);
  });

  it('does not require a consumer on queues that are off on purpose', () => {
    const status = evaluateBackground({
      ages: { events: 1, workflows: 4 },
      queueStats: [
        { queue: 'q.nuts.emails', consumers: 1 },
        { queue: 'q.nuts.workflows', consumers: 0 },
      ],
      ignoreQueues: ['q.nuts.workflows'],
    });
    expect(status.ok).toBe(true);
  });

  it('never counts the dead-letter queue as needing a consumer', () => {
    expect(
      evaluateBackground({
        ages: { events: 1, workflows: 4 },
        queueStats: healthyQueues,
      }).queuesWithoutConsumers,
    ).toEqual([]);
  });

  it('says plainly what is not running when a program is missing', () => {
    const status = evaluateBackground({
      ages: { events: null, workflows: 4 },
      queueStats: [{ queue: 'q.nuts.emails', consumers: 0 }],
    });
    expect(status.ok).toBe(false);
    expect(status.heartbeats['events'].state).toBe('missing');
    expect(status.problems.join(' ')).toMatch(/events is missing/);
    expect(status.problems.join(' ')).toMatch(
      /no consumer on: q\.nuts\.emails/,
    );
  });

  it('flags a stale program and ignores queue stats when the broker is unreachable', () => {
    const status = evaluateBackground({
      ages: { events: 3, workflows: 500 },
      queueStats: null,
    });
    expect(status.ok).toBe(false);
    expect(status.problems).toHaveLength(1);
    expect(status.problems[0]).toMatch(/workflows is stale.*scheduled jobs/);
    expect(status.problems[0]).not.toMatch(/unpaid-order/);
  });

  it('always counts workflows: Temporal is required', () => {
    const ages = { events: 1, workflows: null };
    const status = evaluateBackground({ ages, queueStats: healthyQueues });
    expect(status.ok).toBe(false);
    expect(status.heartbeats['workflows'].state).toBe('missing');
    expect(status.problems.join(' ')).toMatch(/workflows is missing/);
    expect(
      evaluateBackground({
        ages: { ...ages, workflows: 4 },
        queueStats: healthyQueues,
      }).ok,
    ).toBe(true);
  });
});

describe('heartbeat beacons', () => {
  afterEach(() => jest.useRealTimers());

  it('the events beacon writes only the events heartbeat, and the service reads its age', async () => {
    const store = new Map<string, string>();
    const redis = {
      set: jest.fn((k: string, v: string) => {
        store.set(k, v);
        return Promise.resolve('OK');
      }),
      get: jest.fn((k: string) => Promise.resolve(store.get(k) ?? null)),
    };
    const beacon = new EventsHeartbeatService(redis as never);
    beacon.onApplicationBootstrap();
    await new Promise((resolve) => setImmediate(resolve));
    expect([...store.keys()]).toEqual(['nuts:heartbeat:events']);
    expect(redis.set).toHaveBeenCalledWith(
      'nuts:heartbeat:events',
      expect.any(String),
      'EX',
      120,
    );
    expect(
      await new HeartbeatService(redis as never).age('events'),
    ).toBeLessThan(2);
    beacon.onModuleDestroy();
  });

  it('the workflows beacon writes only the workflows heartbeat', async () => {
    const redis = { set: jest.fn().mockResolvedValue('OK') };
    const beacon = new WorkflowsHeartbeatService(redis as never);
    beacon.onApplicationBootstrap();
    await new Promise((resolve) => setImmediate(resolve));
    expect(redis.set).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledWith(
      'nuts:heartbeat:workflows',
      expect.any(String),
      'EX',
      120,
    );
    beacon.onModuleDestroy();
  });

  it('beats again every interval and survives a failed write', async () => {
    jest.useFakeTimers();
    const redis = { set: jest.fn().mockRejectedValue(new Error('down')) };
    const beacon = new EventsHeartbeatService(redis as never);
    jest
      .spyOn((beacon as any).logger, 'warn')
      .mockImplementation(() => undefined);
    beacon.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(HEARTBEAT_INTERVAL_MS);
    expect(redis.set).toHaveBeenCalledTimes(2);
    beacon.onModuleDestroy();
  });

  it('does nothing without Redis', () => {
    const beacon = new EventsHeartbeatService(undefined);
    expect(() => beacon.onApplicationBootstrap()).not.toThrow();
    beacon.onModuleDestroy();
  });
});

describe('HeartbeatWatchdogService', () => {
  afterEach(() => jest.useRealTimers());

  it('reports missing programs once the grace period has passed', async () => {
    jest.useFakeTimers();
    const redis = { get: jest.fn().mockResolvedValue(null) };
    const watchdog = new HeartbeatWatchdogService(
      new HeartbeatService(redis as never, undefined),
    );
    const error = jest
      .spyOn((watchdog as any).logger, 'error')
      .mockImplementation(() => undefined);
    watchdog.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(STARTUP_GRACE_MS);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('events is missing'),
    );
    watchdog.onModuleDestroy();
  });

  it('stays quiet when both programs are beating', async () => {
    const redis = { get: jest.fn().mockResolvedValue(String(Date.now())) };
    const watchdog = new HeartbeatWatchdogService(
      new HeartbeatService(redis as never, undefined),
    );
    const error = jest
      .spyOn((watchdog as any).logger, 'error')
      .mockImplementation(() => undefined);
    await watchdog.warnIfMissing();
    expect(error).not.toHaveBeenCalled();
  });
});

describe('HeartbeatService', () => {
  it('the api reports missing programs and writes nothing', async () => {
    const redis = { set: jest.fn(), get: jest.fn().mockResolvedValue(null) };
    const service = new HeartbeatService(redis as never, undefined);
    const status = await service.status();
    expect(redis.set).not.toHaveBeenCalled();
    expect(status.ok).toBe(false);
    expect(status.heartbeats['events'].state).toBe('missing');
  });

  it('degrades quietly when Redis is unreachable', async () => {
    const redis = { get: jest.fn().mockRejectedValue(new Error('down')) };
    const service = new HeartbeatService(redis as never, undefined);
    expect(await service.age('workflows')).toBeNull();
  });
});
