import { runWithRequestId } from '@api/common/request-context/request-context.util';
import type { TypedEventInput } from '../../events/event-catalog.types';
import { OutboxService } from '../outbox.service';

describe('OutboxService request ids', () => {
  const build = () => {
    const create = jest.fn().mockResolvedValue({});
    const tx = { outboxEvent: { create } };
    const relay = { notifyNewEvent: jest.fn() };
    const service = new OutboxService({} as never, relay as never);
    return { service, tx, create, relay };
  };

  it('stores the request that caused the event so the relay can restore it', async () => {
    const { service, tx, create } = build();
    await runWithRequestId('req-outbox-01', () =>
      service.appendEvent(tx as never, 'order', 'o1', 'order.created', {
        id: 'o1',
      }),
    );
    expect(create.mock.calls[0][0].data.payload).toMatchObject({
      id: 'o1',
      requestId: 'req-outbox-01',
    });
  });

  it('adds nothing outside a request and does not override an explicit id', async () => {
    const { service, tx, create } = build();
    await service.appendEvent(tx as never, 'order', 'o1', 'x', { id: 'o1' });
    expect(create.mock.calls[0][0].data.payload).not.toHaveProperty(
      'requestId',
    );
    await runWithRequestId('req-outbox-02', () =>
      service.appendEvent(tx as never, 'order', 'o1', 'x', {
        requestId: 'kept-id-0001',
      }),
    );
    expect(create.mock.calls[1][0].data.payload.requestId).toBe('kept-id-0001');
  });

  it('wakes the relay only when asked to', async () => {
    const { service, tx, relay } = build();
    await service.appendEvent(tx as never, 'a', '1', 'x', {});
    expect(relay.notifyNewEvent).toHaveBeenCalledTimes(1);
    await service.appendEvent(
      tx as never,
      'a',
      '1',
      'x',
      {},
      { wakeRelay: false },
    );
    expect(relay.notifyNewEvent).toHaveBeenCalledTimes(1);
    service.wakeRelay();
    expect(relay.notifyNewEvent).toHaveBeenCalledTimes(2);
  });

  describe('appendEnvelope', () => {
    // A minimal payload: these tests are about the envelope and the outbox row, not the payload.
    const event = {
      type: 'order.shipped',
      aggregate: { type: 'order', id: 'o1' },
      payload: { orderId: 'o1' },
    } as unknown as TypedEventInput<'order.shipped'>;

    it('stores the whole envelope as the payload, with the row id as the event id', async () => {
      const { service, tx, create } = build();

      const eventId = await runWithRequestId('req-env-0001', () =>
        service.appendEnvelope(tx as never, event, { wakeRelay: false }),
      );

      const data = create.mock.calls[0][0].data;
      expect(data.id).toBe(eventId);
      expect(data).toMatchObject({
        aggregateType: 'order',
        aggregateId: 'o1',
        eventType: 'order.shipped',
        status: 'PENDING',
      });
      expect(data.payload).toMatchObject({
        eventId,
        type: 'order.shipped',
        version: 1,
        aggregate: { type: 'order', id: 'o1' },
        actor: { type: 'system' },
        requestId: 'req-env-0001',
        payload: { orderId: 'o1' },
      });
    });

    it('refuses an event type that breaks the naming rule, writing nothing', async () => {
      const { service, tx, create } = build();

      await expect(
        service.appendEnvelope(
          tx as never,
          {
            ...event,
            type: 'OrderShipped',
          } as never,
        ),
      ).rejects.toThrow(/<aggregate>\.<fact>/);
      expect(create).not.toHaveBeenCalled();
    });

    it('wakes the relay unless told not to', async () => {
      const { service, tx, relay } = build();

      await service.appendEnvelope(tx as never, event);
      expect(relay.notifyNewEvent).toHaveBeenCalledTimes(1);
      await service.appendEnvelope(tx as never, event, { wakeRelay: false });
      expect(relay.notifyNewEvent).toHaveBeenCalledTimes(1);
    });
  });
});

describe('OutboxService.publishStandalone', () => {
  const build = () => {
    const create = jest.fn().mockResolvedValue({});
    const relay = { notifyNewEvent: jest.fn() };
    const service = new OutboxService(
      { outboxEvent: { create } } as never,
      relay as never,
    );
    return { service, create, relay };
  };

  it('writes one outbox row in the standard envelope and wakes the relay', async () => {
    const { service, create, relay } = build();

    const eventId = await service.publishStandalone({
      type: 'payment.webhook_received',
      aggregate: { type: 'webhook', id: 'inbox-1' },
      payload: {
        inboxId: 'inbox-1',
        provider: 'paystack',
        eventType: 'charge.success',
      },
    });

    expect(create).toHaveBeenCalledTimes(1);
    const data = create.mock.calls[0][0].data;
    expect(data.id).toBe(eventId);
    expect(data).toMatchObject({
      aggregateType: 'webhook',
      aggregateId: 'inbox-1',
      eventType: 'payment.webhook_received',
      status: 'PENDING',
    });
    expect(data.payload).toMatchObject({
      eventId,
      type: 'payment.webhook_received',
      version: 1,
      payload: { inboxId: 'inbox-1' },
    });
    expect(relay.notifyNewEvent).toHaveBeenCalledTimes(1);
  });
});

describe('OutboxService wake-up hint', () => {
  const build = (redis: { publish: jest.Mock } | undefined) => {
    const create = jest.fn().mockResolvedValue({});
    const tx = { outboxEvent: { create } };
    const relay = { notifyNewEvent: jest.fn() };
    const service = new OutboxService(
      {} as never,
      relay as never,
      redis as never,
    );
    return { service, tx, relay };
  };

  it('publishes an empty-of-data hint on the wake channel when the relay is woken', () => {
    const redis = { publish: jest.fn().mockResolvedValue(1) };
    const { service, relay } = build(redis);
    service.wakeRelay();
    expect(relay.notifyNewEvent).toHaveBeenCalledTimes(1);
    expect(redis.publish).toHaveBeenCalledTimes(1);
    expect(redis.publish.mock.calls[0][0]).toBe('nuts:outbox:wake');
    expect(redis.publish.mock.calls[0][1]).toMatch(/^\d+$/);
  });

  it('hints after an append that wakes, and not for wakeRelay: false', async () => {
    const redis = { publish: jest.fn().mockResolvedValue(1) };
    const { service, tx } = build(redis);
    await service.appendEvent(
      tx as never,
      'a',
      '1',
      'x',
      {},
      { wakeRelay: false },
    );
    expect(redis.publish).not.toHaveBeenCalled();
    await service.appendEvent(tx as never, 'a', '1', 'x', {});
    expect(redis.publish).toHaveBeenCalledTimes(1);
  });

  it('works without a relay in the process (the api): only the hint goes out', () => {
    const redis = { publish: jest.fn().mockResolvedValue(1) };
    const service = new OutboxService({} as never, undefined, redis as never);
    service.wakeRelay();
    expect(redis.publish).toHaveBeenCalledTimes(1);
  });

  it('never throws when Redis rejects or throws synchronously', async () => {
    const rejecting = {
      publish: jest.fn().mockRejectedValue(new Error('down')),
    };
    const throwing = {
      publish: jest.fn(() => {
        throw new Error('sync boom');
      }),
    };
    expect(() => build(rejecting).service.wakeRelay()).not.toThrow();
    expect(() => build(throwing).service.wakeRelay()).not.toThrow();
    await new Promise((resolve) => setImmediate(resolve));
    expect(rejecting.publish).toHaveBeenCalled();
  });

  it('does not wait for a Redis that never answers', () => {
    jest.useFakeTimers();
    try {
      const redis = { publish: jest.fn(() => new Promise(() => undefined)) };
      const { service } = build(redis);
      expect(() => service.wakeRelay()).not.toThrow();
      jest.advanceTimersByTime(1000);
    } finally {
      jest.useRealTimers();
    }
  });

  it('is fine with no Redis at all', () => {
    expect(() => build(undefined).service.wakeRelay()).not.toThrow();
  });
});
