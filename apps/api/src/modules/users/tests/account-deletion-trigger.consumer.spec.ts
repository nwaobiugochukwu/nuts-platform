import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { fakeRabbit } from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { AccountDeletionTriggerConsumer } from '../consumers/account-deletion-trigger.consumer';

const DAY = 24 * 60 * 60 * 1000;

describe('AccountDeletionTriggerConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let temporal: { startWorkflow: jest.Mock; signal: jest.Mock };
  let consumer: AccountDeletionTriggerConsumer;

  const event = (type: string, payload: object) =>
    buildEnvelope(
      { type, aggregate: { type: 'user', id: 'user-1' }, payload },
      { eventId: 'e-1' },
    );
  const deactivated = (extra: object = {}) =>
    event('user.deactivated', {
      userId: 'user-1',
      deactivatedAt: '2026-01-01T00:00:00.000Z',
      graceEndsAt: new Date(
        Date.parse('2026-01-01T00:00:00.000Z') + 30 * DAY,
      ).toISOString(),
      ...extra,
    });

  beforeEach(() => {
    harness = fakeRabbit();
    temporal = {
      startWorkflow: jest.fn().mockResolvedValue({ started: true }),
      signal: jest.fn().mockResolvedValue(true),
    };
    consumer = new AccountDeletionTriggerConsumer(
      harness.rabbit,
      temporal as never,
    );
    jest
      .spyOn((consumer as any).logger, 'debug')
      .mockImplementation(() => undefined);
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.WF_ACCOUNT_DELETION)(raw);
  }

  it('starts the deletion workflow with the grace period the user service used to pass', async () => {
    await handle(deactivated());

    expect(temporal.startWorkflow).toHaveBeenCalledWith({
      workflowType: 'accountDeletionWorkflow',
      workflowId: 'account-deletion:user-1',
      taskQueue: 'nuts-lifecycle',
      args: [{ userId: 'user-1', gracePeriodMs: 30 * DAY }],
      idReusePolicy: 'ALLOW_DUPLICATE',
    });
  });

  it('does not start a workflow for a deactivation by an admin (no grace period, as before)', async () => {
    await handle(deactivated({ adminId: 'admin-1' }));

    expect(temporal.startWorkflow).not.toHaveBeenCalled();
  });

  it('signals accountReactivated on user.reactivated', async () => {
    await handle(event('user.reactivated', { userId: 'user-1', via: 'SELF' }));

    expect(temporal.signal).toHaveBeenCalledWith(
      'account-deletion:user-1',
      'accountReactivated',
    );
  });

  it('treats a reactivation with no running workflow as success', async () => {
    temporal.signal.mockResolvedValue(false);

    await expect(
      handle(event('user.reactivated', { userId: 'user-1', via: 'SELF' })),
    ).resolves.toBeUndefined();
  });

  it('treats a duplicate start as success', async () => {
    temporal.startWorkflow.mockResolvedValue({
      started: false,
      reason: 'already_started',
    });

    await expect(handle(deactivated())).resolves.toBeUndefined();
  });

  it('throws when Temporal is unreachable, so the queue retries', async () => {
    temporal.startWorkflow.mockRejectedValue(new Error('ECONNREFUSED'));
    temporal.signal.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(handle(deactivated())).rejects.toThrow('ECONNREFUSED');
    await expect(
      handle(event('user.reactivated', { userId: 'user-1', via: 'SELF' })),
    ).rejects.toThrow('ECONNREFUSED');
  });

  it('dead-letters an event without a userId or without usable dates', async () => {
    await expect(
      handle(event('user.reactivated', { via: 'SELF' })),
    ).rejects.toThrow(PermanentConsumerError);
    await expect(
      handle(event('user.deactivated', { userId: 'user-1' })),
    ).rejects.toThrow(PermanentConsumerError);
  });
});
