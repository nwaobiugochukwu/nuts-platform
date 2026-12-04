import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { UserLifecycleConsumer } from '../consumers/user-lifecycle.consumer';

describe('UserLifecycleConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let idempotency: ReturnType<typeof fakeProcessed>;
  let consumer: UserLifecycleConsumer;
  let log: jest.SpyInstance;

  const event = (type: string, payload: object, eventId = 'e-1') =>
    buildEnvelope(
      { type, aggregate: { type: 'user', id: 'user-1' }, payload },
      { eventId },
    );

  const build = (processed = idempotency.processed) => {
    consumer = new UserLifecycleConsumer(harness.rabbit, processed);
    log = jest
      .spyOn((consumer as any).logger, 'log')
      .mockImplementation(() => undefined);
  };

  beforeEach(() => {
    harness = fakeRabbit();
    idempotency = fakeProcessed();
    build();
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.USER_LIFECYCLE)(raw);
  }

  it.each([
    ['user.deactivated', { userId: 'user-1' }],
    ['user.suspended', { userId: 'user-1', suspendedUntil: null }],
    ['user.reactivated', { userId: 'user-1', via: 'SELF' }],
    ['user.deletion_requested', { userId: 'user-1', requestedBy: 'USER' }],
    ['user.anonymised', { userId: 'user-1', hadHistory: true }],
  ])(
    'accepts %s and runs it once under its own consumer name',
    async (type, payload) => {
      await handle(event(type, payload));

      expect(idempotency.runOnce).toHaveBeenCalledWith(
        'user-lifecycle',
        'e-1',
        expect.any(Function),
      );
      expect(log).toHaveBeenCalledWith(`${type} for user user-1`);
    },
  );

  it('skips a redelivered event (by event id)', async () => {
    build(fakeProcessed(['e-1']).processed);
    await handle(event('user.suspended', { userId: 'user-1' }));

    expect(log).not.toHaveBeenCalled();
  });

  it('rejects an event with no userId as permanently unprocessable', async () => {
    await expect(handle(event('user.suspended', {}))).rejects.toThrow(
      /no userId/,
    );
  });
});
