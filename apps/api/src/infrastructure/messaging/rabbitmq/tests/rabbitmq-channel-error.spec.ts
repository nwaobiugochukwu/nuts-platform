import { EventEmitter } from 'events';
import * as amqp from 'amqplib';
import { RabbitMQService } from '../rabbitmq.service';

jest.mock('amqplib');

/**
 * A channel error closes only the channel. Without a listener Node rethrows it as an uncaught
 * exception and the process dies, so the service must log it and rebuild the connection.
 */
describe('RabbitMQService channel failures', () => {
  function brokerDouble() {
    const channel = Object.assign(new EventEmitter(), {
      assertExchange: jest.fn().mockResolvedValue(undefined),
      assertQueue: jest.fn().mockResolvedValue(undefined),
      bindQueue: jest.fn().mockResolvedValue(undefined),
      prefetch: jest.fn().mockResolvedValue(undefined),
      close: jest.fn().mockResolvedValue(undefined),
    });
    const connection = Object.assign(new EventEmitter(), {
      createConfirmChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
    });
    (amqp.connect as jest.Mock).mockResolvedValue(connection);
    return { channel, connection };
  }

  const build = () =>
    new RabbitMQService({
      get: jest.fn((key: string) =>
        key === 'RABBITMQ_ENABLED' ? 'true' : undefined,
      ),
    } as never);

  it('does not throw on a channel error event', async () => {
    const { channel } = brokerDouble();
    const service = build();
    await (service as any).connect();
    expect(() =>
      channel.emit('error', new Error('PRECONDITION_FAILED')),
    ).not.toThrow();
    await service.onModuleDestroy();
  });

  it('marks the broker unavailable and drops the connection when the channel closes', async () => {
    const { channel, connection } = brokerDouble();
    const service = build();
    await (service as any).connect();
    expect(service.isAvailable()).toBe(true);

    channel.emit('close');

    expect(service.isAvailable()).toBe(false);
    expect(connection.close).toHaveBeenCalled();
    await service.onModuleDestroy();
  });
});
