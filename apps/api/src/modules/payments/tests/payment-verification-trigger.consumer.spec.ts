import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { fakeRabbit } from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { PaymentVerificationTriggerConsumer } from '../consumers/payment-verification-trigger.consumer';

describe('PaymentVerificationTriggerConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let temporal: { startWorkflow: jest.Mock; signal: jest.Mock };
  let consumer: PaymentVerificationTriggerConsumer;

  const event = (type: string, payload: object = { paymentId: 'pay-1' }) =>
    buildEnvelope(
      { type, aggregate: { type: 'payment', id: 'pay-1' }, payload },
      { eventId: 'e-1' },
    );

  beforeEach(() => {
    harness = fakeRabbit();
    temporal = {
      startWorkflow: jest.fn().mockResolvedValue({ started: true }),
      signal: jest.fn().mockResolvedValue(true),
    };
    consumer = new PaymentVerificationTriggerConsumer(
      harness.rabbit,
      temporal as never,
    );
    jest
      .spyOn((consumer as any).logger, 'debug')
      .mockImplementation(() => undefined);
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.WF_PAYMENT_VERIFICATION)(raw);
  }

  it('starts the verification workflow on payment.initiated', async () => {
    await handle(event('payment.initiated'));

    expect(temporal.startWorkflow).toHaveBeenCalledWith({
      workflowType: 'paymentVerificationWorkflow',
      workflowId: 'payment-verification:pay-1',
      taskQueue: 'nuts-payments',
      args: [{ paymentId: 'pay-1' }],
      idReusePolicy: 'REJECT_DUPLICATE',
    });
    expect(temporal.signal).not.toHaveBeenCalled();
  });

  it('treats a duplicate start as success', async () => {
    temporal.startWorkflow.mockResolvedValue({
      started: false,
      reason: 'already_started',
    });

    await expect(handle(event('payment.initiated'))).resolves.toBeUndefined();
  });

  it.each(['payment.confirmed', 'payment.failed'])(
    'signals paymentSettled on %s',
    async (type) => {
      await handle(event(type));

      expect(temporal.signal).toHaveBeenCalledWith(
        'payment-verification:pay-1',
        'paymentSettled',
      );
      expect(temporal.startWorkflow).not.toHaveBeenCalled();
    },
  );

  it('is fine when no workflow is running to signal', async () => {
    temporal.signal.mockResolvedValue(false);

    await expect(handle(event('payment.confirmed'))).resolves.toBeUndefined();
  });

  it('throws when Temporal is unreachable, so the queue retries', async () => {
    temporal.startWorkflow.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(handle(event('payment.initiated'))).rejects.toThrow(
      'ECONNREFUSED',
    );

    harness = fakeRabbit();
    consumer = new PaymentVerificationTriggerConsumer(
      harness.rabbit,
      temporal as never,
    );
    temporal.signal.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(handle(event('payment.failed'))).rejects.toThrow(
      'ECONNREFUSED',
    );
  });

  it('dead-letters an event without a paymentId', async () => {
    await expect(handle(event('payment.initiated', {}))).rejects.toThrow(
      PermanentConsumerError,
    );
    expect(temporal.startWorkflow).not.toHaveBeenCalled();
  });
});
