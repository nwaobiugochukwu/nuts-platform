import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { SecurityAlertsConsumer } from '../consumers/security-alerts.consumer';

describe('SecurityAlertsConsumer', () => {
  let rabbit: ReturnType<typeof fakeRabbit>;
  let runner: FakeTransactionRunner;
  let prisma: {
    user: { findUnique: jest.Mock };
    vendor: { findUnique: jest.Mock };
    admin: { findUnique: jest.Mock };
  };
  let consumer: SecurityAlertsConsumer;

  const event = (type: string, payload: object, eventId = 'e-1') =>
    buildEnvelope(
      { type, aggregate: { type: 'security', id: 'x' }, payload },
      { eventId },
    );

  const locked = (over: object = {}) => ({
    email: 'ada@example.com',
    until: new Date(Date.now() + 15 * 60_000).toISOString(),
    ...over,
  });

  const build = (processed = fakeProcessed()) => {
    rabbit = fakeRabbit();
    runner = new FakeTransactionRunner();
    prisma = {
      user: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'u-1', email: 'ada@example.com' }),
      },
      vendor: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'v-1', email: 'shop@example.com' }),
      },
      admin: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    consumer = new SecurityAlertsConsumer(
      rabbit.rabbit,
      prisma as never,
      runner as never,
      processed.processed,
    );
  };

  const handle = async (raw: unknown) => {
    await consumer.onModuleInit();
    return rabbit.handlerFor(RABBITMQ_QUEUES.SECURITY_ALERTS)(raw);
  };

  beforeEach(() => build());

  it('listens on its own queue', async () => {
    await consumer.onModuleInit();
    expect(rabbit.consume).toHaveBeenCalledWith(
      'q.nuts.security-alerts',
      expect.any(Function),
    );
  });

  it('emails and notifies the shopper whose account was locked', async () => {
    await handle(event('security.account_locked', locked()));

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'ada@example.com' },
      select: { id: true, email: true },
    });
    expect(runner.emitted).toEqual([
      expect.objectContaining({
        aggregateType: 'email',
        eventType: 'email.dispatch',
        payload: expect.objectContaining({
          to: 'ada@example.com',
          subject: 'Your account was temporarily locked',
          type: 'security_account_locked',
        }),
      }),
      expect.objectContaining({
        aggregateType: 'notification',
        eventType: 'notification.dispatch',
        payload: expect.objectContaining({
          userId: 'u-1',
          role: 'USER',
          title: 'Account temporarily locked',
          category: 'securityAlerts',
          priority: 'HIGH',
          dedupeKey: 'SECURITY:account-locked:e-1',
        }),
      }),
    ]);
    expect(runner.emitted[1].payload.message).toEqual(
      expect.stringContaining('15 minutes'),
    );
  });

  it('looks a vendor lock up as a vendor', async () => {
    await handle(
      event(
        'security.account_locked',
        locked({ email: 'shop@example.com', role: 'VENDOR' }),
      ),
    );

    expect(prisma.vendor.findUnique).toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(runner.emitted[1].payload).toMatchObject({
      userId: 'v-1',
      role: 'VENDOR',
      link: '/vendor/settings',
    });
  });

  it('falls back to an admin when no shopper has the address', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.admin.findUnique.mockResolvedValue({
      id: 'a-1',
      email: 'ada@example.com',
    });

    await handle(event('security.account_locked', locked()));

    expect(runner.emitted[1].payload).toMatchObject({
      userId: 'a-1',
      role: 'ADMIN',
    });
  });

  it('sends nothing for an address that belongs to no account', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await handle(event('security.account_locked', locked()));

    expect(runner.emitted).toEqual([]);
  });

  it('tells the account holder a replayed token signed one session out', async () => {
    await handle(
      event('security.token_reuse_detected', {
        userId: 'u-1',
        role: 'USER',
        scope: 'SESSION',
        sessionId: 's-1',
      }),
    );

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      select: { id: true, email: true },
    });
    expect(runner.emitted[0].payload).toMatchObject({
      to: 'ada@example.com',
      subject: 'We signed you out for your security',
    });
    expect(runner.emitted[1].payload).toMatchObject({
      userId: 'u-1',
      role: 'USER',
      title: 'Suspicious sign-in activity',
      dedupeKey: 'SECURITY:token-reuse:e-1',
      message: expect.stringContaining('One of your sessions was signed out'),
    });
  });

  it('says every device was signed out when the whole account was revoked', async () => {
    await handle(
      event('security.token_reuse_detected', {
        userId: 'v-1',
        role: 'VENDOR',
        scope: 'ALL_SESSIONS',
      }),
    );

    expect(prisma.vendor.findUnique).toHaveBeenCalledWith({
      where: { id: 'v-1' },
      select: { id: true, email: true },
    });
    expect(runner.emitted[1].payload.message).toEqual(
      expect.stringContaining('signed out on all your devices'),
    );
  });

  it('is idempotent: a redelivered event is skipped by id', async () => {
    build(fakeProcessed(['e-1']));

    await handle(event('security.account_locked', locked()));

    expect(runner.emitted).toEqual([]);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('a lookup failure goes back to the queue to be retried', async () => {
    prisma.user.findUnique.mockRejectedValue(new Error('db down'));

    await expect(
      handle(event('security.account_locked', locked())),
    ).rejects.toThrow('db down');
    expect(runner.emitted).toEqual([]);
  });

  it.each([
    [
      'user.password_changed (the user-emails consumer owns it)',
      event('user.password_changed', { userId: 'u-1', email: 'a@b.c' }),
    ],
    ['a message that is not an envelope', { email: 'ada@example.com' }],
    ['a lock with no email', event('security.account_locked', { until: 'x' })],
    [
      'a reuse with no user',
      event('security.token_reuse_detected', { role: 'USER' }),
    ],
  ])('dead-letters %s at once', async (_label, raw) => {
    await expect(handle(raw)).rejects.toMatchObject({
      name: 'PermanentConsumerError',
    });
    expect(runner.emitted).toEqual([]);
  });
});
