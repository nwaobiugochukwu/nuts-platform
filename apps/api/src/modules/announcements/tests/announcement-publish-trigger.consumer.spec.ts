import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { fakeRabbit } from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { AnnouncementPublishTriggerConsumer } from '../consumers/announcement-publish-trigger.consumer';

describe('AnnouncementPublishTriggerConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let temporal: { startWorkflow: jest.Mock; terminate: jest.Mock };
  let calls: string[];
  let consumer: AnnouncementPublishTriggerConsumer;

  const at = '2026-06-01T10:00:00.000Z';
  const event = (type: string, payload: object) =>
    buildEnvelope(
      { type, aggregate: { type: 'announcement', id: 'a-1' }, payload },
      { eventId: 'e-1' },
    );
  const base = { announcementId: 'a-1', audience: 'ALL' };

  beforeEach(() => {
    harness = fakeRabbit();
    calls = [];
    temporal = {
      startWorkflow: jest.fn(() => {
        calls.push('start');
        return Promise.resolve({ started: true });
      }),
      terminate: jest.fn(() => {
        calls.push('terminate');
        return Promise.resolve(true);
      }),
    };
    consumer = new AnnouncementPublishTriggerConsumer(
      harness.rabbit,
      temporal as never,
    );
    jest
      .spyOn((consumer as any).logger, 'debug')
      .mockImplementation(() => undefined);
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.WF_ANNOUNCEMENT)(raw);
  }

  it('starts the publish timer on announcement.scheduled with the scheduledAt of the event', async () => {
    await handle(event('announcement.scheduled', { ...base, scheduledAt: at }));

    expect(temporal.terminate).not.toHaveBeenCalled();
    expect(temporal.startWorkflow).toHaveBeenCalledWith({
      workflowType: 'announcementPublishWorkflow',
      workflowId: 'announcement:a-1',
      taskQueue: 'nuts-comms',
      args: [{ announcementId: 'a-1', scheduledAtMs: Date.parse(at) }],
      idReusePolicy: 'ALLOW_DUPLICATE_FAILED_ONLY',
    });
  });

  it('replaces the timer on announcement.rescheduled: terminate first, then start with the new time', async () => {
    const later = '2026-06-02T10:00:00.000Z';
    await handle(
      event('announcement.rescheduled', {
        ...base,
        scheduledAt: later,
        previousScheduledAt: at,
      }),
    );

    expect(calls).toEqual(['terminate', 'start']);
    expect(temporal.terminate).toHaveBeenCalledWith(
      'announcement:a-1',
      expect.any(String),
    );
    expect(temporal.startWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 'announcement:a-1',
        args: [{ announcementId: 'a-1', scheduledAtMs: Date.parse(later) }],
        idReusePolicy: 'ALLOW_DUPLICATE',
      }),
    );
  });

  it('still starts the new timer when no old one is running', async () => {
    temporal.terminate.mockResolvedValue(false);

    await handle(
      event('announcement.rescheduled', { ...base, scheduledAt: at }),
    );

    expect(temporal.startWorkflow).toHaveBeenCalledTimes(1);
  });

  it('terminates the timer on announcement.archived and starts nothing', async () => {
    await handle(
      event('announcement.archived', { ...base, previousStatus: 'SCHEDULED' }),
    );

    expect(temporal.terminate).toHaveBeenCalledWith(
      'announcement:a-1',
      expect.any(String),
    );
    expect(temporal.startWorkflow).not.toHaveBeenCalled();
  });

  it('treats a duplicate scheduled event as success', async () => {
    temporal.startWorkflow.mockResolvedValue({
      started: false,
      reason: 'already_started',
    });

    await expect(
      handle(event('announcement.scheduled', { ...base, scheduledAt: at })),
    ).resolves.toBeUndefined();
  });

  it('throws when Temporal is unreachable, so the queue retries', async () => {
    temporal.startWorkflow.mockRejectedValue(new Error('ECONNREFUSED'));
    temporal.terminate.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(
      handle(event('announcement.scheduled', { ...base, scheduledAt: at })),
    ).rejects.toThrow('ECONNREFUSED');
    await expect(
      handle(event('announcement.rescheduled', { ...base, scheduledAt: at })),
    ).rejects.toThrow('ECONNREFUSED');
    await expect(
      handle(event('announcement.archived', { ...base, previousStatus: 'X' })),
    ).rejects.toThrow('ECONNREFUSED');
  });

  it('does not start a new timer if terminating the old one failed', async () => {
    temporal.terminate.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(
      handle(event('announcement.rescheduled', { ...base, scheduledAt: at })),
    ).rejects.toThrow();
    expect(temporal.startWorkflow).not.toHaveBeenCalled();
  });

  it('dead-letters an event without an id or without a usable scheduledAt', async () => {
    await expect(
      handle(event('announcement.scheduled', { scheduledAt: at })),
    ).rejects.toThrow(PermanentConsumerError);
    await expect(
      handle(event('announcement.scheduled', { ...base, scheduledAt: 'soon' })),
    ).rejects.toThrow(PermanentConsumerError);
  });
});
