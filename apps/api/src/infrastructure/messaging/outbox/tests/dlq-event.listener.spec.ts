import { DlqEventListener } from '../dlq-event.listener';

describe('DlqEventListener', () => {
  const report = {
    queue: 'q.nuts.emails',
    routingKey: 'q.nuts.emails',
    eventType: 'order.shipped',
    messageId: 'm-1',
    attempts: 3,
    reason: 'retries-exhausted' as const,
    errorName: 'Error',
    errorSummary: 'db down',
  };
  let outbox: { publishStandalone: jest.Mock };
  let rabbit: { setDeadLetterListener: jest.Mock };
  let publisher: DlqEventListener;

  beforeEach(() => {
    outbox = { publishStandalone: jest.fn().mockResolvedValue('id') };
    rabbit = { setDeadLetterListener: jest.fn() };
    publisher = new DlqEventListener(rabbit as never, outbox as never);
  });

  it('registers itself as the broker dead-letter listener', async () => {
    publisher.onModuleInit();
    const listener = rabbit.setDeadLetterListener.mock.calls[0][0];
    await listener(report);
    expect(outbox.publishStandalone).toHaveBeenCalledTimes(1);
  });

  it('publishes dlq.message_dead_lettered through the standalone outbox helper', async () => {
    await publisher.publish(report);
    expect(outbox.publishStandalone).toHaveBeenCalledWith({
      type: 'dlq.message_dead_lettered',
      aggregate: { type: 'dlq', id: 'q.nuts.emails' },
      payload: report,
    });
  });

  it('never reports on the ops-alerts queue or on ops events (no loop)', async () => {
    await publisher.publish({ ...report, queue: 'q.nuts.ops-alerts' });
    await publisher.publish({ ...report, eventType: 'outbox.event_dead' });
    expect(outbox.publishStandalone).not.toHaveBeenCalled();
  });

  it('lets a failed publish reject to the broker hook, which only logs it', async () => {
    outbox.publishStandalone.mockRejectedValue(new Error('db down'));
    await expect(publisher.publish(report)).rejects.toThrow('db down');
  });
});
