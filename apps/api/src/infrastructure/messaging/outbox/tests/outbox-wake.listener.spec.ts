import { OutboxWakeListener } from '../outbox-wake.listener';

type Handler = (...args: unknown[]) => void;

function fakeRedis(opts: { subscribeFails?: boolean } = {}) {
  const handlers = new Map<string, Handler>();
  const sub: Record<string, jest.Mock> = {
    on: jest.fn((event: string, fn: Handler) => {
      handlers.set(event, fn);
      return sub;
    }),
    subscribe: opts.subscribeFails
      ? jest.fn().mockRejectedValue(new Error('redis down'))
      : jest.fn().mockResolvedValue(1),
    unsubscribe: jest.fn().mockResolvedValue(1),
    quit: jest.fn().mockResolvedValue('OK'),
  };
  const redis = { duplicate: jest.fn(() => sub) };
  return { redis, sub, handlers };
}

describe('OutboxWakeListener', () => {
  it('subscribes on a duplicated connection and wakes the relay on a hint', async () => {
    const { redis, sub, handlers } = fakeRedis();
    const relay = { notifyNewEvent: jest.fn() };
    const listener = new OutboxWakeListener(relay as never, redis as never);
    await listener.onModuleInit();
    expect(redis.duplicate).toHaveBeenCalledTimes(1);
    expect(sub.subscribe).toHaveBeenCalledWith('nuts:outbox:wake');
    handlers.get('message')?.('nuts:outbox:wake', '123');
    expect(relay.notifyNewEvent).toHaveBeenCalledTimes(1);
    handlers.get('message')?.('some:other:channel', '1');
    expect(relay.notifyNewEvent).toHaveBeenCalledTimes(1);
  });

  it('coalesces a burst: every hint goes to the relay, which runs one pass at a time', async () => {
    // Real relay behaviour: a wake while a pass is running is ignored (isProcessing guard).
    let running = false;
    let passes = 0;
    let release: () => void = () => undefined;
    const relay = {
      notifyNewEvent: jest.fn(() => {
        if (running) return;
        running = true;
        passes += 1;
        void new Promise<void>((resolve) => (release = resolve)).then(() => {
          running = false;
        });
      }),
    };
    const { redis, handlers } = fakeRedis();
    const listener = new OutboxWakeListener(relay as never, redis as never);
    await listener.onModuleInit();
    for (let i = 0; i < 50; i += 1) {
      handlers.get('message')?.('nuts:outbox:wake', String(i));
    }
    expect(passes).toBe(1);
    release();
  });

  it('survives Redis errors: logs once, does not throw, relay is untouched', async () => {
    const { redis, handlers } = fakeRedis({ subscribeFails: true });
    const relay = { notifyNewEvent: jest.fn() };
    const listener = new OutboxWakeListener(relay as never, redis as never);
    const warn = jest
      .spyOn(
        (listener as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      )
      .mockImplementation(() => undefined);
    await expect(listener.onModuleInit()).resolves.toBeUndefined();
    handlers.get('error')?.(new Error('again'));
    handlers.get('error')?.(new Error('and again'));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(relay.notifyNewEvent).not.toHaveBeenCalled();
  });

  it('does nothing without a Redis client', async () => {
    const listener = new OutboxWakeListener({
      notifyNewEvent: jest.fn(),
    } as never);
    await expect(listener.onModuleInit()).resolves.toBeUndefined();
    await expect(listener.onModuleDestroy()).resolves.toBeUndefined();
  });

  it('unsubscribes and quits on destroy, and tolerates a failing quit', async () => {
    const { redis, sub } = fakeRedis();
    const listener = new OutboxWakeListener(
      { notifyNewEvent: jest.fn() } as never,
      redis as never,
    );
    await listener.onModuleInit();
    await listener.onModuleDestroy();
    expect(sub.unsubscribe).toHaveBeenCalledWith('nuts:outbox:wake');
    expect(sub.quit).toHaveBeenCalledTimes(1);

    const second = fakeRedis();
    second.sub.quit.mockRejectedValue(new Error('gone'));
    const l2 = new OutboxWakeListener(
      { notifyNewEvent: jest.fn() } as never,
      second.redis as never,
    );
    await l2.onModuleInit();
    await expect(l2.onModuleDestroy()).resolves.toBeUndefined();
  });
});
