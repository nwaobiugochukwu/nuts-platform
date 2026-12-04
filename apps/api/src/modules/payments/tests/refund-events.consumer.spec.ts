import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RefundEventsConsumer } from '../consumers/refund-events.consumer';

describe('RefundEventsConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let idempotency: ReturnType<typeof fakeProcessed>;
  let prisma: { admin: { findMany: jest.Mock } };
  let runner: FakeTransactionRunner;
  let consumer: RefundEventsConsumer;

  const refunded = {
    refundId: 'refund_1',
    paymentId: 'pay_1',
    orderId: 'order_1',
    orderNumber: 'N-1',
    userId: 'user_1',
    amount: '5000',
    currency: 'ngn',
    providerReference: 'nuts_refund_abc',
    providerRefundId: '77',
  };
  const failed = {
    refundId: 'refund_1',
    paymentId: 'pay_1',
    orderId: 'order_1',
    orderNumber: 'N-1',
    amount: '5000',
    currency: 'ngn',
    providerReference: 'nuts_refund_abc',
    providerStatus: 'failed',
    requestedByAdminId: 'admin_9',
  };
  const needsAttention = {
    kind: 'refund' as const,
    paymentId: 'pay_1',
    orderId: 'order_1',
    refundId: 'refund_1',
    attempts: 25,
    reason: 'Automatic reconciliation reached its attempt limit.',
  };

  const event = (type: string, payload: object, eventId = 'e-1') =>
    buildEnvelope(
      { type, aggregate: { type: 'payment', id: 'pay_1' }, payload },
      { eventId },
    );

  const build = (processed = idempotency.processed) => {
    consumer = new RefundEventsConsumer(
      harness.rabbit,
      prisma as never,
      runner as never,
      processed,
    );
  };

  beforeEach(() => {
    harness = fakeRabbit();
    idempotency = fakeProcessed();
    prisma = {
      admin: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'admin_1' }, { id: 'admin_2' }]),
      },
    };
    runner = new FakeTransactionRunner({});
    build();
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.REFUND_EVENTS)(raw);
  }

  const dedupeKeys = () =>
    runner.emitted.map((e) => (e.payload as { dedupeKey: string }).dedupeKey);

  describe('payment.refunded', () => {
    it('tells the customer, with the same notice the settlement transaction used to queue itself', async () => {
      await handle(event('payment.refunded', refunded));

      expect(runner.emitted).toEqual([
        {
          aggregateType: 'notification',
          aggregateId: 'PAYMENT_REFUNDED:refund_1:USER:user_1',
          eventType: 'notification.dispatch',
          payload: {
            userId: 'user_1',
            role: 'USER',
            type: 'PAYMENT_REFUNDED',
            title: 'Refund processed',
            message:
              'Your refund of NGN 5000.00 has been processed for order #N-1.',
            priority: 'HIGH',
            link: '/order/order_1',
            metadata: {
              orderId: 'order_1',
              refundId: 'refund_1',
              providerReference: 'nuts_refund_abc',
            },
            dedupeKey: 'PAYMENT_REFUNDED:refund_1:USER:user_1',
          },
        },
      ]);
      expect(idempotency.runOnce).toHaveBeenCalledWith(
        'refund-events',
        'e-1',
        expect.any(Function),
      );
    });

    it('has nobody to tell when the customer account is gone', async () => {
      await handle(event('payment.refunded', { ...refunded, userId: null }));

      expect(runner.emitted).toEqual([]);
    });

    it('does not tell the customer twice for a redelivered event', async () => {
      build(fakeProcessed(['e-1']).processed);

      await handle(event('payment.refunded', refunded));

      expect(runner.emitted).toEqual([]);
    });

    it('queues the notice with a stable key, so even a second event id cannot create a second notice', async () => {
      await handle(event('payment.refunded', refunded, 'e-1'));
      await handle(event('payment.refunded', refunded, 'e-2'));

      // Both runs name the same dedupe key; the notification store drops the second.
      expect(dedupeKeys()).toEqual([
        'PAYMENT_REFUNDED:refund_1:USER:user_1',
        'PAYMENT_REFUNDED:refund_1:USER:user_1',
      ]);
    });
  });

  describe('payment.refund_failed', () => {
    it('tells every active admin, once each', async () => {
      await handle(event('payment.refund_failed', failed));

      expect(dedupeKeys()).toEqual([
        'REFUND_FAILED:refund_1:ADMIN:admin_1',
        'REFUND_FAILED:refund_1:ADMIN:admin_2',
      ]);
      expect(runner.emitted[0].payload).toMatchObject({
        userId: 'admin_1',
        role: 'ADMIN',
        type: 'PAYMENT_FAILED',
        title: 'Refund failed',
        link: '/admin/order/order_1',
      });
      expect(runner.emitted[0].payload.message).toContain('nuts_refund_abc');
      expect(runner.emitted[0].payload.message).toContain('previous state');
    });

    it('queues nothing when there is no active admin', async () => {
      prisma.admin.findMany.mockResolvedValue([]);

      await handle(event('payment.refund_failed', failed));

      expect(runner.emitted).toEqual([]);
    });
  });

  describe('payment.reconciliation_needed', () => {
    it('tells every active admin that a refund needs attention, with the reason', async () => {
      await handle(event('payment.reconciliation_needed', needsAttention));

      expect(dedupeKeys()).toEqual([
        'RECONCILIATION_NEEDED:refund:refund_1:ADMIN:admin_1',
        'RECONCILIATION_NEEDED:refund:refund_1:ADMIN:admin_2',
      ]);
      expect(runner.emitted[0].payload).toMatchObject({
        userId: 'admin_1',
        role: 'ADMIN',
        type: 'SYSTEM_ANNOUNCEMENT',
        title: 'A refund needs attention',
        priority: 'HIGH',
        link: '/admin/order/order_1',
        metadata: {
          kind: 'refund',
          paymentId: 'pay_1',
          refundId: 'refund_1',
          attempts: 25,
        },
      });
      expect(runner.emitted[0].payload.message).toContain('attempt limit');
    });

    it('also covers a charge that stayed unresolved, keyed by the payment', async () => {
      await handle(
        event('payment.reconciliation_needed', {
          kind: 'charge',
          paymentId: 'pay_7',
          reason: 'No confirmation after 30 minutes.',
        }),
      );

      expect(dedupeKeys()).toEqual([
        'RECONCILIATION_NEEDED:charge:pay_7:ADMIN:admin_1',
        'RECONCILIATION_NEEDED:charge:pay_7:ADMIN:admin_2',
      ]);
      expect(runner.emitted[0].payload).toMatchObject({
        title: 'A payment could not be verified',
        link: '/admin/order',
      });
      expect(runner.emitted[0].payload.message).toContain(
        'could not be verified',
      );
      expect(runner.emitted[0].payload.message).not.toContain('refund');
    });

    it('links a charge notice to its order and keeps charge and refund keys apart', async () => {
      await handle(
        event('payment.reconciliation_needed', {
          kind: 'charge',
          paymentId: 'pay_1',
          orderId: 'order_9',
          attempts: 4,
          reason: 'Still unresolved after 4 checks.',
        }),
      );

      expect(dedupeKeys()).toEqual([
        'RECONCILIATION_NEEDED:charge:pay_1:ADMIN:admin_1',
        'RECONCILIATION_NEEDED:charge:pay_1:ADMIN:admin_2',
      ]);
      expect(runner.emitted[0].payload).toMatchObject({
        link: '/admin/order/order_9',
        metadata: { kind: 'charge', paymentId: 'pay_1', attempts: 4 },
      });
    });

    it('does not repeat the notices for a redelivered event, and a new event for the same refund reuses the keys', async () => {
      build(fakeProcessed(['e-1']).processed);
      await handle(event('payment.reconciliation_needed', needsAttention));
      expect(runner.emitted).toEqual([]);

      build();
      harness.consumers.length = 0;
      await handle(
        event('payment.reconciliation_needed', needsAttention, 'e-2'),
      );
      expect(dedupeKeys()).toEqual([
        'RECONCILIATION_NEEDED:refund:refund_1:ADMIN:admin_1',
        'RECONCILIATION_NEEDED:refund:refund_1:ADMIN:admin_2',
      ]);
    });
  });

  it('queues all the notices of one event in a single transaction, all or none', async () => {
    await handle(event('payment.refund_failed', failed));

    expect(runner.runs).toEqual(['refund-events.notify']);
  });

  it('a rollback queues nothing, and the failure goes back to the queue to be retried', async () => {
    runner.discardOnRollback = true;
    prisma.admin.findMany.mockRejectedValue(new Error('db down'));

    await expect(
      handle(event('payment.reconciliation_needed', needsAttention)),
    ).rejects.toThrow('db down');

    expect(runner.emitted).toEqual([]);
  });

  it.each([
    ['another event type', event('payment.confirmed', refunded)],
    ['a message that is not an envelope', { refundId: 'refund_1' }],
  ])('dead-letters %s at once', async (_label, raw) => {
    await expect(handle(raw)).rejects.toMatchObject({
      name: 'PermanentConsumerError',
    });
    expect(runner.emitted).toEqual([]);
  });

  it('consumes in the worker program, on its own queue', async () => {
    await consumer.onModuleInit();
    expect(harness.consume).toHaveBeenCalledTimes(1);
    expect(harness.consume).toHaveBeenCalledWith(
      RABBITMQ_QUEUES.REFUND_EVENTS,
      expect.any(Function),
    );
  });
});
