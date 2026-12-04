import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { fakeRabbit } from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RefundReconcileTriggerConsumer } from '../consumers/refund-reconcile-trigger.consumer';

describe('RefundReconcileTriggerConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let temporal: { startWorkflow: jest.Mock };
  let consumer: RefundReconcileTriggerConsumer;

  const event = (payload: object = { refundId: 'ref-1' }) =>
    buildEnvelope(
      {
        type: 'payment.refund_requested',
        aggregate: { type: 'payment', id: 'pay-1' },
        payload,
      },
      { eventId: 'e-1' },
    );

  beforeEach(() => {
    harness = fakeRabbit();
    temporal = {
      startWorkflow: jest.fn().mockResolvedValue({ started: true }),
    };
    consumer = new RefundReconcileTriggerConsumer(
      harness.rabbit,
      temporal as never,
    );
    jest
      .spyOn((consumer as any).logger, 'debug')
      .mockImplementation(() => undefined);
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.WF_REFUND)(raw);
  }

  it('starts the reconcile workflow with the id and arguments the refund service used to pass', async () => {
    await handle(event());

    expect(temporal.startWorkflow).toHaveBeenCalledWith({
      workflowType: 'refundReconcileWorkflow',
      workflowId: 'refund:ref-1',
      taskQueue: 'nuts-payments',
      args: [{ refundId: 'ref-1' }],
      idReusePolicy: 'REJECT_DUPLICATE',
    });
  });

  it('treats a duplicate start as success', async () => {
    temporal.startWorkflow.mockResolvedValue({
      started: false,
      reason: 'already_started',
    });

    await expect(handle(event())).resolves.toBeUndefined();
  });

  it('throws when Temporal is unreachable, so the queue retries', async () => {
    temporal.startWorkflow.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(handle(event())).rejects.toThrow('ECONNREFUSED');
  });

  it('dead-letters an event without a refundId', async () => {
    await expect(handle(event({}))).rejects.toThrow(PermanentConsumerError);
    expect(temporal.startWorkflow).not.toHaveBeenCalled();
  });
});
