import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { OpsAlertsConsumer } from '../consumers/ops-alerts.consumer';

/** A tiny in-memory stand-in for the Redis commands the consumer uses. */
function fakeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    set: jest.fn((key: string, value: string, ...args: unknown[]) => {
      if (args.includes('NX') && store.has(key)) return Promise.resolve(null);
      store.set(key, value);
      return Promise.resolve('OK');
    }),
    incr: jest.fn((key: string) => {
      const next = Number(store.get(key) ?? 0) + 1;
      store.set(key, String(next));
      return Promise.resolve(next);
    }),
    incrby: jest.fn((key: string, by: number) => {
      const next = Number(store.get(key) ?? 0) + by;
      store.set(key, String(next));
      return Promise.resolve(next);
    }),
    expire: jest.fn().mockResolvedValue(1),
    getdel: jest.fn((key: string) => {
      const value = store.get(key) ?? null;
      store.delete(key);
      return Promise.resolve(value);
    }),
    del: jest.fn((key: string) => {
      store.delete(key);
      return Promise.resolve(1);
    }),
  };
}

describe('OpsAlertsConsumer', () => {
  let rabbit: ReturnType<typeof fakeRabbit>;
  let runner: FakeTransactionRunner;
  let redis: ReturnType<typeof fakeRedis>;
  let prisma: { admin: { findMany: jest.Mock } };
  let consumer: OpsAlertsConsumer;

  const event = (type: string, payload: object, eventId = 'e-1') =>
    buildEnvelope(
      { type, aggregate: { type: 'x', id: 'x' }, payload },
      { eventId },
    );

  const dlq = (over: object = {}) => ({
    queue: 'q.nuts.emails',
    routingKey: 'q.nuts.emails',
    eventType: 'order.shipped',
    messageId: 'm-1',
    attempts: 3,
    reason: 'retries-exhausted',
    errorName: 'Error',
    errorSummary: 'db down',
    ...over,
  });

  const build = (processed = fakeProcessed()) => {
    rabbit = fakeRabbit();
    runner = new FakeTransactionRunner();
    redis = fakeRedis();
    prisma = {
      admin: {
        findMany: jest.fn().mockResolvedValue([{ id: 'a-1' }, { id: 'a-2' }]),
      },
    };
    consumer = new OpsAlertsConsumer(
      rabbit.rabbit,
      prisma as never,
      runner as never,
      processed.processed,
      redis as never,
    );
  };

  const handle = async (raw: unknown) => {
    await consumer.onModuleInit();
    return rabbit.handlerFor(RABBITMQ_QUEUES.OPS_ALERTS)(raw);
  };

  beforeEach(() => build());

  it('listens on its own queue', async () => {
    await consumer.onModuleInit();
    expect(rabbit.consume).toHaveBeenCalledWith(
      'q.nuts.ops-alerts',
      expect.any(Function),
    );
  });

  it('notifies every active admin about a dead-lettered message, without bodies', async () => {
    await handle(event('dlq.message_dead_lettered', dlq()));

    expect(prisma.admin.findMany).toHaveBeenCalledWith({
      where: { isActive: true },
      select: { id: true },
    });
    expect(runner.emitted).toHaveLength(2);
    expect(runner.emitted[0]).toMatchObject({
      aggregateType: 'notification',
      aggregateId: 'OPS_ALERT:dlq.message_dead_lettered:e-1:ADMIN:a-1',
      eventType: 'notification.dispatch',
      payload: {
        userId: 'a-1',
        role: 'ADMIN',
        title: 'A message was dead-lettered',
        priority: 'HIGH',
        dedupeKey: 'OPS_ALERT:dlq.message_dead_lettered:e-1:ADMIN:a-1',
      },
    });
    expect(runner.emitted[0].payload.message).toEqual(
      expect.stringContaining('q.nuts.emails'),
    );
    expect(runner.emitted[1].payload.userId).toBe('a-2');
  });

  it.each([
    [
      'outbox.event_dead',
      {
        outboxEventId: 'o-1',
        eventType: 'order.shipped',
        attempts: 8,
        lastError: 'x',
      },
      'An event could not be published',
    ],
    [
      'outbox.event_stalled',
      {
        pending: 2,
        stuck: 0,
        dead: 1,
        oldestAgeSeconds: 600,
        brokerAvailable: false,
        sample: [],
      },
      'The event outbox is stalled',
    ],
    [
      'payment.webhook_failed',
      {
        inboxId: 'i-1',
        provider: 'paystack',
        eventType: 'charge.success',
        attempts: 2,
        reason: 'timeout',
      },
      'A payment webhook is failing',
    ],
    [
      'announcement.failed',
      { announcementId: 'an-1', audience: 'ALL', reason: 'no recipients' },
      'An announcement failed to deliver',
    ],
    [
      'workflow.failed',
      {
        workflowType: 'cartRecoveryWorkflow',
        workflowId: 'cart-recovery:c-1',
        taskQueue: 'nuts-lifecycle',
        reason: 'db down',
      },
      'A workflow failed',
    ],
  ])('turns %s into an admin notice', async (type, payload, title) => {
    await handle(event(type, payload));
    expect(runner.emitted).toHaveLength(2);
    expect(runner.emitted[0].payload.title).toBe(title);
  });

  it('rate limits workflow failures per workflow type', async () => {
    const failed = (id: string) =>
      event(
        'workflow.failed',
        {
          workflowType: 'cartRecoveryWorkflow',
          workflowId: `cart-recovery:${id}`,
          taskQueue: 'nuts-lifecycle',
          reason: 'db down',
        },
        id,
      );
    await handle(failed('e-1'));
    await handle(failed('e-2'));
    expect(runner.emitted).toHaveLength(2); // two admins, one notice
    expect(runner.emitted[0].payload.message).toEqual(
      expect.stringContaining('cart-recovery:e-1'),
    );
    expect(
      redis.store.get(
        'nuts:ops-alert:suppressed:workflow.failed:cartRecoveryWorkflow',
      ),
    ).toBe('1');
  });

  it('is idempotent on redelivery of the same event id', async () => {
    build(fakeProcessed(['e-1']));
    await handle(event('dlq.message_dead_lettered', dlq()));
    expect(runner.emitted).toEqual([]);
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('sends one notice per queue per window and counts the repeats', async () => {
    await handle(event('dlq.message_dead_lettered', dlq(), 'e-1'));
    await handle(event('dlq.message_dead_lettered', dlq(), 'e-2'));
    await handle(event('dlq.message_dead_lettered', dlq(), 'e-3'));

    expect(runner.emitted).toHaveLength(2); // two admins, one notice
    expect(redis.set).toHaveBeenCalledWith(
      'nuts:ops-alert:gate:dlq.message_dead_lettered:q.nuts.emails',
      '1',
      'EX',
      600,
      'NX',
    );
    expect(
      redis.store.get(
        'nuts:ops-alert:suppressed:dlq.message_dead_lettered:q.nuts.emails',
      ),
    ).toBe('2');
  });

  it('adds the suppressed count to the next notice, then resets it', async () => {
    await handle(event('dlq.message_dead_lettered', dlq(), 'e-1'));
    await handle(event('dlq.message_dead_lettered', dlq(), 'e-2'));
    await handle(event('dlq.message_dead_lettered', dlq(), 'e-3'));
    // the window ends
    redis.store.delete(
      'nuts:ops-alert:gate:dlq.message_dead_lettered:q.nuts.emails',
    );
    runner.emitted.length = 0;

    await handle(event('dlq.message_dead_lettered', dlq(), 'e-4'));

    expect(runner.emitted[0].payload.message).toEqual(
      expect.stringContaining('2 similar alerts were held back'),
    );
    expect(runner.emitted[0].payload.metadata).toMatchObject({ suppressed: 2 });
    expect(
      redis.store.has(
        'nuts:ops-alert:suppressed:dlq.message_dead_lettered:q.nuts.emails',
      ),
    ).toBe(false);
  });

  it('rate limits per queue, so another queue still notifies', async () => {
    await handle(event('dlq.message_dead_lettered', dlq(), 'e-1'));
    await handle(
      event(
        'dlq.message_dead_lettered',
        dlq({ queue: 'q.nuts.inventory' }),
        'e-2',
      ),
    );
    expect(runner.emitted).toHaveLength(4);
  });

  it('frees the window when sending fails, so the retry still notifies', async () => {
    prisma.admin.findMany.mockRejectedValueOnce(new Error('db down'));
    await expect(
      handle(event('dlq.message_dead_lettered', dlq(), 'e-1')),
    ).rejects.toThrow('db down');
    expect(redis.store.size).toBe(0);

    await handle(event('dlq.message_dead_lettered', dlq(), 'e-1'));
    expect(runner.emitted).toHaveLength(2);
  });

  it('still notifies when Redis is unreachable', async () => {
    redis.set.mockRejectedValue(new Error('redis down'));
    (consumer as any).logger.warn = jest.fn();

    await handle(event('dlq.message_dead_lettered', dlq()));

    expect(runner.emitted).toHaveLength(2);
  });

  it('sends nothing, and does not use the window, when there is no active admin', async () => {
    prisma.admin.findMany.mockResolvedValue([]);
    await handle(event('dlq.message_dead_lettered', dlq()));
    expect(runner.emitted).toEqual([]);
  });

  it('refuses types it is not bound to, such as payment.reconciliation_needed', async () => {
    await expect(
      handle(
        event('payment.reconciliation_needed', { kind: 'refund', reason: 'x' }),
      ),
    ).rejects.toThrow();
    expect(runner.emitted).toEqual([]);
  });
});
