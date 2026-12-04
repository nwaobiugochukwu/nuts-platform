import { AnnouncementStatus } from '@prisma/client';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { DELIVERY_BATCH_SIZE } from '@api/modules/announcements/constants/announcement-delivery.constants';
import {
  fakeAnnouncementStore,
  type FakeAnnouncementRow,
} from '@api/modules/announcements/tests/fake-announcement-store-spec';
import { AnnouncementFanoutConsumer } from '../consumers/announcement-fanout.consumer';

describe('AnnouncementFanoutConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let idempotency: ReturnType<typeof fakeProcessed>;
  let runner: FakeTransactionRunner;
  let store: ReturnType<typeof fakeAnnouncementStore>;
  let users: Array<{ id: string }>;
  /** dedupeKey -> userId: stands in for the notifications table (unique dedupeKey). */
  let notified: Map<string, string>;
  let createBatch: jest.Mock;
  let prisma: any;
  let consumer: AnnouncementFanoutConsumer;

  const ids = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `u-${String(i).padStart(5, '0')}`,
    }));
  const event = (eventId = 'e-1') =>
    buildEnvelope(
      {
        type: DomainEvents.ANNOUNCEMENT_PUBLISHED,
        aggregate: { type: 'announcement', id: 'a-1' },
        payload: { announcementId: 'a-1', audience: 'CUSTOMERS' },
      },
      { eventId },
    );

  const build = (initial: Partial<FakeAnnouncementRow> = {}) => {
    store = fakeAnnouncementStore({
      status: AnnouncementStatus.PUBLISHING,
      processingAt: new Date(),
      ...initial,
    });
    notified = new Map();
    createBatch = jest.fn(({ recipients, announcementId, role }) => {
      let created = 0;
      for (const userId of recipients) {
        const key = `announcement:${announcementId}:${role}:${userId}`;
        if (!notified.has(key)) {
          notified.set(key, userId);
          created += 1;
        }
      }
      return Promise.resolve(created);
    });
    const byId = (afterId?: string) =>
      users
        .filter((u) => !afterId || u.id > afterId)
        .sort((a, b) => a.id.localeCompare(b.id));
    prisma = {
      announcement: store.announcement,
      user: {
        findMany: jest.fn(({ where, take }) =>
          Promise.resolve(byId(where.id?.gt).slice(0, take)),
        ),
      },
      vendor: { findMany: jest.fn(() => Promise.resolve([])) },
      notification: {
        findFirst: jest.fn(({ where }) => {
          const prefix = where.dedupeKey.startsWith as string;
          const matching = [...notified]
            .filter(([k]) => k.startsWith(prefix))
            .map(([, userId]) => userId)
            .sort();
          return Promise.resolve(
            matching.length ? { userId: matching[matching.length - 1] } : null,
          );
        }),
        count: jest.fn(({ where }) =>
          Promise.resolve(
            [...notified.keys()].filter((k) =>
              k.startsWith(where.dedupeKey.startsWith),
            ).length,
          ),
        ),
      },
    };
    runner = new FakeTransactionRunner({ announcement: store.announcement });
    consumer = new AnnouncementFanoutConsumer(
      harness.rabbit,
      prisma,
      { createAnnouncementBatch: createBatch } as never,
      runner as never,
      idempotency.processed,
    );
    jest
      .spyOn((consumer as any).logger, 'error')
      .mockImplementation(() => undefined);
    jest
      .spyOn((consumer as any).logger, 'log')
      .mockImplementation(() => undefined);
    jest
      .spyOn((consumer as any).logger, 'warn')
      .mockImplementation(() => undefined);
  };

  beforeEach(() => {
    harness = fakeRabbit();
    idempotency = fakeProcessed();
    users = ids(DELIVERY_BATCH_SIZE * 2 + 50);
    build();
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.ANNOUNCEMENT_FANOUT)(raw);
  }

  it('registers on its own queue', async () => {
    await consumer.onModuleInit();
    expect(harness.consume).toHaveBeenCalledWith(
      RABBITMQ_QUEUES.ANNOUNCEMENT_FANOUT,
      expect.any(Function),
    );
  });

  it('notifies the whole audience in chunks and ends PUBLISHED with the recipient count', async () => {
    await handle(event());
    expect(createBatch).toHaveBeenCalledTimes(3);
    expect(createBatch.mock.calls.map(([a]) => a.recipients.length)).toEqual([
      DELIVERY_BATCH_SIZE,
      DELIVERY_BATCH_SIZE,
      50,
    ]);
    expect(notified.size).toBe(users.length);
    expect(store.row.status).toBe(AnnouncementStatus.PUBLISHED);
    expect(store.row.recipientCount).toBe(users.length);
    expect(store.row.publishedAt).toBeInstanceOf(Date);
    expect(store.row.processingAt).toBeNull();
    expect(runner.audited[0]).toMatchObject({
      action: 'ANNOUNCEMENT_PUBLISHED',
    });
  });

  it('resumes after a mid-way failure from the last notified recipient, without duplicates', async () => {
    const original = createBatch.getMockImplementation()!;
    let calls = 0;
    createBatch.mockImplementation((input) => {
      calls += 1;
      if (calls === 2) return Promise.reject(new Error('db blip'));
      return original(input);
    });

    await expect(handle(event('e-1'))).rejects.toThrow('db blip');
    expect(notified.size).toBe(DELIVERY_BATCH_SIZE);
    expect(store.row.status).toBe(AnnouncementStatus.PUBLISHING);

    // The retry (a new delivery of the same event) continues after the first chunk.
    createBatch.mockClear();
    createBatch.mockImplementation(original);
    await handle(event('e-1'));
    expect(createBatch.mock.calls[0][0].recipients[0]).toBe(
      users[DELIVERY_BATCH_SIZE].id,
    );
    expect(notified.size).toBe(users.length);
    expect(store.row.status).toBe(AnnouncementStatus.PUBLISHED);
    expect(store.row.recipientCount).toBe(users.length);
  });

  it('a redelivery after completion creates nothing and changes nothing', async () => {
    await handle(event());
    createBatch.mockClear();
    await handle(event('e-2'));
    expect(createBatch).not.toHaveBeenCalled();
    expect(notified.size).toBe(users.length);
    expect(runner.audited).toHaveLength(1);
  });

  it('a re-claimed stalled lease (new event) re-runs without duplicate notifications', async () => {
    users = ids(30);
    build();
    // Everyone was already notified but the row never reached PUBLISHED.
    await handle(event('e-1'));
    store.row.status = AnnouncementStatus.PUBLISHING;
    store.row.recipientCount = 0;
    await handle(event('e-recovery'));
    expect(notified.size).toBe(30);
    expect(store.row.recipientCount).toBe(30);
    expect(store.row.status).toBe(AnnouncementStatus.PUBLISHED);
  });

  describe('time budget', () => {
    /** A clock that advances `step` ms per reading. */
    const useClock = (step: number) => {
      let t = 0;
      jest.spyOn(consumer as any, 'now').mockImplementation(() => (t += step));
    };
    const continuationEvent = (n: number, eventId = `c-${n}`) =>
      buildEnvelope(
        {
          type: DomainEvents.ANNOUNCEMENT_PUBLISHED,
          aggregate: { type: 'announcement', id: 'a-1' },
          payload: {
            announcementId: 'a-1',
            audience: 'CUSTOMERS',
            trigger: 'continuation',
            continuation: { sequence: n },
          },
        },
        { eventId },
      );

    it('stops after the budget, publishes a continuation, and the continuation finishes the rest exactly once', async () => {
      useClock(25_000); // budget is reached after the first chunk
      await handle(event());
      expect(createBatch).toHaveBeenCalledTimes(1);
      expect(notified.size).toBe(DELIVERY_BATCH_SIZE);
      expect(store.row.status).toBe(AnnouncementStatus.PUBLISHING);
      expect(runner.published).toHaveLength(1);
      expect(runner.published[0]).toMatchObject({
        type: DomainEvents.ANNOUNCEMENT_PUBLISHED,
        payload: {
          announcementId: 'a-1',
          trigger: 'continuation',
          continuation: {
            resumeAfter: users[DELIVERY_BATCH_SIZE - 1].id,
            sequence: 1,
          },
        },
      });

      // Drain the chain of continuations.
      let n = 1;
      while (store.row.status === AnnouncementStatus.PUBLISHING && n < 10) {
        await handle(continuationEvent(n));
        n += 1;
      }
      expect(store.row.status).toBe(AnnouncementStatus.PUBLISHED);
      expect(notified.size).toBe(users.length);
      expect(store.row.recipientCount).toBe(users.length);
      const all = createBatch.mock.calls.flatMap(([a]) => a.recipients);
      expect(new Set(all).size).toBe(all.length); // no recipient sent twice
      expect(runner.audited).toHaveLength(1);
    });

    it('stays PUBLISHING until everyone is done and a redelivered continuation is then a no-op', async () => {
      useClock(25_000);
      await handle(event());
      expect(store.row.status).toBe(AnnouncementStatus.PUBLISHING);
      jest.restoreAllMocks();
      jest
        .spyOn((consumer as any).logger, 'warn')
        .mockImplementation(() => undefined);
      await handle(continuationEvent(1));
      expect(store.row.status).toBe(AnnouncementStatus.PUBLISHED);
      createBatch.mockClear();
      await handle(continuationEvent(1, 'c-dup'));
      expect(createBatch).not.toHaveBeenCalled();
      expect(runner.audited).toHaveLength(1);
      expect(notified.size).toBe(users.length);
    });

    it('a duplicate continuation while still PUBLISHING resumes from the cursor without duplicates', async () => {
      useClock(25_000);
      await handle(event());
      await handle(continuationEvent(1, 'c-a'));
      await handle(continuationEvent(1, 'c-b'));
      const all = createBatch.mock.calls.flatMap(([a]) => a.recipients);
      expect(new Set(all).size).toBe(all.length);
      expect(notified.size).toBeLessThanOrEqual(users.length);
    });
  });

  it('does nothing for an announcement that is not PUBLISHING (archived, reset)', async () => {
    build({ status: AnnouncementStatus.ARCHIVED });
    await handle(event());
    expect(createBatch).not.toHaveBeenCalled();
    expect(store.row.status).toBe(AnnouncementStatus.ARCHIVED);
  });

  it('a non-retryable failure (retired audience) marks FAILED and publishes announcement.failed', async () => {
    build({ audience: 'ADMINISTRATORS' });
    await handle(event());
    expect(store.row.status).toBe(AnnouncementStatus.FAILED);
    expect(store.row.lastError).toContain('retired');
    expect(createBatch).not.toHaveBeenCalled();
    expect(runner.published).toHaveLength(1);
    expect(runner.published[0]).toMatchObject({
      type: DomainEvents.ANNOUNCEMENT_FAILED,
      payload: { announcementId: 'a-1', audience: 'ADMINISTRATORS' },
    });
    expect(runner.audited[0]).toMatchObject({
      action: 'ANNOUNCEMENT_DELIVERY_FAILED',
    });
  });

  it('a destination that is not allowed for the audience fails the announcement', async () => {
    build({ link: '/vendor/wallet' });
    await handle(event());
    expect(store.row.status).toBe(AnnouncementStatus.FAILED);
    expect(runner.published[0].type).toBe(DomainEvents.ANNOUNCEMENT_FAILED);
  });

  it('rethrows a transient error without marking the row FAILED', async () => {
    createBatch.mockRejectedValueOnce(new Error('connection reset'));
    await expect(handle(event())).rejects.toThrow('connection reset');
    expect(store.row.status).toBe(AnnouncementStatus.PUBLISHING);
    expect(runner.published).toEqual([]);
  });

  it('refuses an event with no announcement id as a permanent failure', async () => {
    await expect(
      handle(
        buildEnvelope(
          {
            type: DomainEvents.ANNOUNCEMENT_PUBLISHED,
            aggregate: { type: 'announcement', id: 'a-1' },
            payload: { audience: 'CUSTOMERS' } as never,
          },
          { eventId: 'e-no-id' },
        ),
      ),
    ).rejects.toThrow(/no announcementId/);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it('does nothing for an announcement that no longer exists', async () => {
    prisma.announcement.findUnique = jest.fn().mockResolvedValue(null);

    await handle(event());

    expect(createBatch).not.toHaveBeenCalled();
  });

  it('stops without finishing when it loses the lease part-way, leaving it for the claimer', async () => {
    prisma.announcement.updateMany = jest.fn().mockResolvedValue({ count: 0 });

    await handle(event());

    // One chunk went out, then the lease check said the row left PUBLISHING, so it stopped.
    expect(createBatch).toHaveBeenCalledTimes(1);
    expect(store.row.status).toBe(AnnouncementStatus.PUBLISHING);
  });

  it('rejects a message that is not an announcement.published envelope (dead-letter)', async () => {
    await expect(handle({ not: 'an envelope' })).rejects.toThrow();
    await expect(
      handle(
        buildEnvelope(
          {
            type: DomainEvents.ANNOUNCEMENT_ARCHIVED,
            aggregate: { type: 'announcement', id: 'a-1' },
            payload: { announcementId: 'a-1' },
          },
          { eventId: 'e-3' },
        ),
      ),
    ).rejects.toThrow();
  });

  it('skips a redelivered event id', async () => {
    idempotency = fakeProcessed(['e-1']);
    build();
    await handle(event('e-1'));
    expect(createBatch).not.toHaveBeenCalled();
  });
});
