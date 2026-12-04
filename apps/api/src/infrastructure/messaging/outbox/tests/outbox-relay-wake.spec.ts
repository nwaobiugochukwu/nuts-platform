import { MAX_TRAILING_PASSES, OutboxRelay } from '../outbox.relay';

// A pass with no rows ends right after its claim transaction, so counting transactions counts passes.
function build() {
  const gates: Array<() => void> = [];
  let passes = 0;
  let hold = true;
  let onPass: (() => void) | undefined;
  const prisma = {
    $transaction: jest.fn(async () => {
      passes += 1;
      onPass?.();
      if (hold) await new Promise<void>((resolve) => gates.push(resolve));
      return [];
    }),
  };
  const rabbit = { isAvailable: () => true, publish: jest.fn() };
  const relay = new OutboxRelay(prisma as never, rabbit as never);
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  return {
    wakeEveryPass: () => {
      onPass = () => relay.notifyNewEvent();
    },
    relay,
    passes: () => passes,
    release: async () => {
      gates.shift()?.();
      await flush();
    },
    free: () => {
      hold = false;
      gates.splice(0).forEach((gate) => gate());
    },
    flush,
  };
}

describe('OutboxRelay wake while a pass is running', () => {
  it('idle: one wake is one pass', async () => {
    const h = build();
    h.free();
    h.relay.notifyNewEvent();
    await h.flush();
    expect(h.passes()).toBe(1);
  });

  it('a wake mid-pass triggers exactly one trailing pass', async () => {
    const h = build();
    h.relay.notifyNewEvent();
    await h.flush();
    expect(h.passes()).toBe(1);
    h.relay.notifyNewEvent();
    await h.flush();
    expect(h.passes()).toBe(1);
    await h.release();
    expect(h.passes()).toBe(2);
    await h.release();
    await h.flush();
    expect(h.passes()).toBe(2);
  });

  it('a burst of 50 wakes mid-pass triggers one trailing pass', async () => {
    const h = build();
    h.relay.notifyNewEvent();
    await h.flush();
    for (let i = 0; i < 50; i += 1) h.relay.notifyNewEvent();
    await h.release();
    await h.release();
    await h.flush();
    expect(h.passes()).toBe(2);
  });

  it('a poll tick mid-pass does not owe a pass', async () => {
    const h = build();
    h.relay.notifyNewEvent();
    await h.flush();
    await h.relay.processOutboxEvents();
    await h.release();
    await h.flush();
    expect(h.passes()).toBe(1);
  });

  it('caps consecutive immediate passes when wakes never stop', async () => {
    const h = build();
    h.wakeEveryPass();
    h.free();
    h.relay.notifyNewEvent();
    await h.flush();
    // The first pass plus at most MAX_TRAILING_PASSES immediate ones, then the poll takes over.
    expect(h.passes()).toBe(1 + MAX_TRAILING_PASSES);
    await h.relay.processOutboxEvents();
    expect(h.passes()).toBeGreaterThan(1 + MAX_TRAILING_PASSES);
  });
});
