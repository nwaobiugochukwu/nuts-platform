import { OutboxStatus } from '@prisma/client';
import { OUTBOX_MAX_ATTEMPTS } from '../outbox-backoff.util';
import { OutboxRelay } from '../outbox.relay';

const DAY = 24 * 60 * 60 * 1000;

describe('OutboxRelay under failure', () => {
  let relay: OutboxRelay;
  let prisma: any;
  let rabbit: { isAvailable: jest.Mock; publish: jest.Mock };

  const event = (id: string, attempts = 0) => ({
    id,
    eventType: 'order.shipped',
    payload: { orderId: id },
    attempts,
  });

  beforeEach(() => {
    prisma = {
      $transaction: jest.fn((cb: (tx: any) => Promise<unknown>) => cb(prisma)),
      $queryRaw: jest.fn().mockResolvedValue([]),
      outboxEvent: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    rabbit = {
      isAvailable: jest.fn().mockReturnValue(true),
      publish: jest.fn().mockResolvedValue(true),
    };
    relay = new OutboxRelay(prisma, rabbit as never);
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn((relay as any).logger, level)
        .mockImplementation(() => undefined);
    }
  });

  const settleCalls = () =>
    prisma.outboxEvent.updateMany.mock.calls.map((c: any[]) => c[0]);
  const settled = (status: OutboxStatus) =>
    settleCalls().filter((call: any) => call.data.status === status);

  it('claims with a row lock that skips rows another relay holds, and waits for a failed row retry time', async () => {
    await relay.processOutboxEvents();

    const sql = (prisma.$queryRaw.mock.calls[0][0] as string[]).join('?');
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql).not.toContain('attempts < 5');
    expect(sql).toContain('next_attempt_at <= now()');
    expect(sql).toContain('LIMIT 50');
  });

  it('publishes each event with its outbox row id as the message id, so consumers can ignore a redelivery', async () => {
    prisma.$queryRaw.mockResolvedValue([event('row-1')]);

    await relay.processOutboxEvents();

    expect(rabbit.publish).toHaveBeenCalledWith(
      'order.shipped',
      expect.anything(),
      expect.objectContaining({ messageId: 'row-1' }),
    );
  });

  it('settles a mixed batch per event: published ones PUBLISHED, refused ones FAILED', async () => {
    prisma.$queryRaw.mockResolvedValue([event('a'), event('b'), event('c')]);
    rabbit.publish.mockImplementation(
      (_type: string, payload: { orderId: string }) =>
        Promise.resolve(payload.orderId !== 'b'),
    );

    await relay.processOutboxEvents();

    expect(settled(OutboxStatus.PUBLISHED)[0].where.id.in.sort()).toEqual([
      'a',
      'c',
    ]);
    expect(settled(OutboxStatus.FAILED).map((c: any) => c.where.id)).toEqual([
      'b',
    ]);
    expect(settled(OutboxStatus.FAILED)[0].data.attempts).toEqual({
      increment: 1,
    });
  });

  it('when publishing throws, marks every claimed row FAILED with the error and frees the relay', async () => {
    prisma.$queryRaw.mockResolvedValue([event('a'), event('b')]);
    rabbit.publish.mockRejectedValue(new Error('channel closed'));

    await expect(relay.processOutboxEvents()).resolves.toBeUndefined();

    const failed = settled(OutboxStatus.FAILED);
    expect(failed.map((c: any) => c.where)).toEqual([
      { id: 'a', status: OutboxStatus.PROCESSING },
      { id: 'b', status: OutboxStatus.PROCESSING },
    ]);
    expect(failed[0].data.lastError).toBe('channel closed');
    expect(failed[0].data.attempts).toEqual({ increment: 1 });

    // The next run is not blocked by the failed one.
    prisma.$queryRaw.mockResolvedValue([]);
    await relay.processOutboxEvents();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('after a crash between publish and settle, the rows go back to FAILED and will be published again (at least once)', async () => {
    prisma.$queryRaw.mockResolvedValue([event('a')]);
    prisma.outboxEvent.updateMany
      .mockResolvedValueOnce({ count: 1 }) // claim -> PROCESSING
      .mockRejectedValueOnce(new Error('connection lost')) // settle -> PUBLISHED fails
      .mockResolvedValue({ count: 1 });

    await relay.processOutboxEvents();

    expect(rabbit.publish).toHaveBeenCalledTimes(1);
    expect(settled(OutboxStatus.FAILED)[0].where.id).toBe('a');
  });

  it('runs one batch at a time even if woken repeatedly', async () => {
    let release: (value: boolean) => void = () => undefined;
    prisma.$queryRaw.mockResolvedValue([event('a')]);
    rabbit.publish.mockReturnValue(
      new Promise<boolean>((resolve) => (release = resolve)),
    );

    const first = relay.processOutboxEvents();
    await new Promise((resolve) => setImmediate(resolve));
    await relay.processOutboxEvents();
    relay.notifyNewEvent();
    // Nothing started a second batch while the first was publishing.
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    release(true);
    await first;
    await new Promise((resolve) => setImmediate(resolve));

    // The wake that arrived mid-pass is owed exactly one trailing pass.
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('pauses with one warning while the broker is down, and says when it resumes', async () => {
    rabbit.isAvailable.mockReturnValue(false);
    await relay.processOutboxEvents();
    await relay.processOutboxEvents();

    expect((relay as any).logger.warn).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).not.toHaveBeenCalled();

    rabbit.isAvailable.mockReturnValue(true);
    await relay.processOutboxEvents();

    expect((relay as any).logger.log).toHaveBeenCalledWith(
      expect.stringContaining('available again'),
    );
    expect(prisma.$queryRaw).toHaveBeenCalled();
  });

  it('idles, warning once, while the outbox table does not exist yet', async () => {
    prisma.$queryRaw.mockRejectedValue(
      Object.assign(new Error('missing'), { code: 'P2021' }),
    );

    await relay.processOutboxEvents();
    await relay.processOutboxEvents();

    expect((relay as any).logger.warn).toHaveBeenCalledTimes(1);
    expect((relay as any).logger.error).not.toHaveBeenCalled();
  });

  it('wakes the relay immediately when told a new event was stored', async () => {
    relay.notifyNewEvent();
    await new Promise((resolve) => setImmediate(resolve));

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  describe('housekeeping', () => {
    it('removes only PUBLISHED rows older than 90 days, in batches of 1000', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-11-27T03:00:00.000Z'));
      prisma.outboxEvent.findMany.mockResolvedValue([
        { id: 'x1' },
        { id: 'x2' },
      ]);
      prisma.outboxEvent.deleteMany.mockResolvedValue({ count: 2 });

      await relay.prunePublishedEvents();

      expect(prisma.outboxEvent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: OutboxStatus.PUBLISHED,
            processedAt: { lt: new Date(Date.now() - 90 * DAY) },
          },
          take: 1000,
        }),
      );
      expect(prisma.outboxEvent.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ['x1', 'x2'] }, status: OutboxStatus.PUBLISHED },
      });
      jest.useRealTimers();
    });

    it('removes DEAD rows older than 180 days', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-11-27T03:00:00.000Z'));
      prisma.outboxEvent.findMany.mockResolvedValue([]);
      prisma.outboxEvent.deleteMany.mockResolvedValue({ count: 0 });

      await relay.prunePublishedEvents();

      expect(prisma.outboxEvent.deleteMany).toHaveBeenCalledWith({
        where: {
          status: OutboxStatus.DEAD,
          createdAt: { lt: new Date(Date.now() - 180 * DAY) },
        },
      });
      jest.useRealTimers();
    });

    it('a failed cleanup is logged, not thrown', async () => {
      prisma.outboxEvent.findMany.mockRejectedValue(new Error('db down'));

      await expect(relay.prunePublishedEvents()).resolves.toBeUndefined();
      expect((relay as any).logger.error).toHaveBeenCalled();
    });

    it('raises an alert listing delayed, stuck or exhausted events', async () => {
      prisma.outboxEvent.findMany.mockResolvedValue([
        {
          id: 'e1',
          eventType: 'order.shipped',
          status: 'FAILED',
          attempts: 5,
          lastError: 'x',
          createdAt: new Date(),
        },
      ]);

      await relay.reportStalledEvents();

      expect((relay as any).logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Outbox reliability alert'),
      );
    });

    it('stays quiet when nothing is stalled', async () => {
      await relay.reportStalledEvents();

      expect((relay as any).logger.error).not.toHaveBeenCalled();
    });
  });

  it('schedules a refused event for a later retry instead of the next tick', async () => {
    prisma.$queryRaw.mockResolvedValue([event('a', 1)]);
    rabbit.publish.mockResolvedValue(false);

    await relay.processOutboxEvents();

    const failed = settled(OutboxStatus.FAILED)[0];
    expect(failed.data.nextAttemptAt).toBeInstanceOf(Date);
    expect(failed.data.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('gives up after the last allowed attempt: the row becomes DEAD with no retry time', async () => {
    prisma.$queryRaw.mockResolvedValue([event('a', OUTBOX_MAX_ATTEMPTS - 1)]);
    rabbit.publish.mockResolvedValue(false);

    await relay.processOutboxEvents();

    expect(settled(OutboxStatus.FAILED)).toHaveLength(0);
    const dead = settled(OutboxStatus.DEAD)[0];
    expect(dead.where).toEqual({ id: 'a' });
    expect(dead.data.nextAttemptAt).toBeNull();
    expect((relay as any).logger.error).toHaveBeenCalledWith(
      expect.stringContaining('DEAD'),
    );
  });

  it('the stalled-event alert lists DEAD rows, not rows still retrying', async () => {
    await relay.reportStalledEvents();

    const where = prisma.outboxEvent.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain(OutboxStatus.DEAD);
    expect(JSON.stringify(where)).not.toContain('gte');
  });

  describe('operations events', () => {
    const created = () =>
      prisma.outboxEvent.create.mock.calls.map((c: any[]) => c[0].data);

    it('publishes outbox.event_dead in the same transaction that marks the row DEAD', async () => {
      prisma.$queryRaw.mockResolvedValue([event('a', OUTBOX_MAX_ATTEMPTS - 1)]);
      rabbit.publish.mockResolvedValue(false);
      const order: string[] = [];
      prisma.$transaction.mockImplementation(
        async (cb: (tx: any) => Promise<unknown>) => {
          const tx = {
            outboxEvent: {
              updateMany: jest.fn((args: any) => {
                order.push(`update:${args.data.status}`);
                return Promise.resolve({ count: 1 });
              }),
              create: jest.fn((args: any) => {
                order.push(`create:${args.data.eventType}`);
                return Promise.resolve({});
              }),
            },
          };
          return cb(tx);
        },
      );
      // the claim query also uses $transaction: let it through to the raw mock
      const claimTx = prisma;
      prisma.$transaction.mockImplementationOnce(
        (cb: (tx: any) => Promise<unknown>) => cb(claimTx),
      );

      await relay.processOutboxEvents();

      expect(order).toEqual(['update:DEAD', 'create:outbox.event_dead']);
    });

    it('carries ids, type and a redacted error, and no payload', async () => {
      prisma.$queryRaw.mockResolvedValue([event('a', OUTBOX_MAX_ATTEMPTS - 1)]);
      rabbit.publish.mockResolvedValue(false);

      await relay.processOutboxEvents();

      const [row] = created();
      expect(row.eventType).toBe('outbox.event_dead');
      expect(row.aggregateType).toBe('outbox');
      expect(row.payload.payload).toEqual({
        outboxEventId: 'a',
        eventType: 'order.shipped',
        attempts: OUTBOX_MAX_ATTEMPTS,
        lastError: 'RabbitMQ publish failed or disconnected',
      });
      expect(JSON.stringify(row.payload)).not.toContain('orderId');
    });

    it('does not publish for a row that is still retrying', async () => {
      prisma.$queryRaw.mockResolvedValue([event('a', 0)]);
      rabbit.publish.mockResolvedValue(false);

      await relay.processOutboxEvents();

      expect(created()).toEqual([]);
    });

    it('does not publish another ops event when an ops event itself dies (no loop)', async () => {
      for (const eventType of [
        'outbox.event_dead',
        'outbox.event_stalled',
        'dlq.message_dead_lettered',
      ]) {
        prisma.$queryRaw.mockResolvedValue([
          { ...event('x', OUTBOX_MAX_ATTEMPTS - 1), eventType },
        ]);
        rabbit.publish.mockResolvedValue(false);

        await relay.processOutboxEvents();
      }

      expect(settled(OutboxStatus.DEAD)).toHaveLength(3);
      expect(created()).toEqual([]);
    });

    it('does not publish when another relay already settled the row', async () => {
      prisma.$queryRaw.mockResolvedValue([event('a', OUTBOX_MAX_ATTEMPTS - 1)]);
      rabbit.publish.mockResolvedValue(false);
      prisma.outboxEvent.updateMany.mockResolvedValue({ count: 0 });

      await relay.processOutboxEvents();

      expect(created()).toEqual([]);
    });

    const stalled = (id: string, status: OutboxStatus) => ({
      id,
      eventType: 'order.shipped',
      status,
      attempts: 1,
      lastError: 'secret',
      createdAt: new Date(Date.now() - 600_000),
    });

    it('publishes the stalled report instead of only logging, with counts and a sample', async () => {
      prisma.outboxEvent.findMany.mockResolvedValue([
        stalled('a', OutboxStatus.PENDING),
        stalled('b', OutboxStatus.DEAD),
      ]);

      await relay.reportStalledEvents();
      await new Promise((resolve) => setImmediate(resolve));

      const [row] = created();
      expect(row.eventType).toBe('outbox.event_stalled');
      expect(row.payload.payload).toMatchObject({
        pending: 1,
        stuck: 0,
        dead: 1,
        brokerAvailable: true,
        sample: [
          expect.objectContaining({ outboxEventId: 'a' }),
          expect.objectContaining({ outboxEventId: 'b' }),
        ],
      });
      expect(JSON.stringify(row.payload)).not.toContain('secret');
      expect((relay as any).logger.error).toHaveBeenCalled();
    });

    it('publishes at most one stalled report per interval but keeps logging every check', async () => {
      prisma.outboxEvent.findMany.mockResolvedValue([
        stalled('a', OutboxStatus.DEAD),
      ]);

      await relay.reportStalledEvents();
      await relay.reportStalledEvents();
      await relay.reportStalledEvents();
      await new Promise((resolve) => setImmediate(resolve));

      expect(created()).toHaveLength(1);
      expect((relay as any).logger.error).toHaveBeenCalledTimes(3);
    });

    it('publishes nothing when the outbox is healthy, and a failed publish only warns', async () => {
      await relay.reportStalledEvents();
      expect(created()).toEqual([]);

      prisma.outboxEvent.findMany.mockResolvedValue([
        stalled('a', OutboxStatus.DEAD),
      ]);
      prisma.outboxEvent.create.mockRejectedValue(new Error('db down'));
      await relay.reportStalledEvents();
      await new Promise((resolve) => setImmediate(resolve));
      expect((relay as any).logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('stalled report'),
      );
    });
  });
});
