import { NOTIFICATION_REDIS_CHANNEL } from '../services/notifications.service';
import { NotificationsSseSubscriberService } from '../services/notifications-sse-subscriber.service';

describe('NotificationsSseSubscriberService', () => {
  function build() {
    const handlers: Record<string, (...args: unknown[]) => void> = {};
    const sub = {
      on: jest.fn((event: string, handler: (...args: unknown[]) => void) => {
        handlers[event] = handler;
      }),
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn().mockResolvedValue(undefined),
      quit: jest.fn().mockResolvedValue(undefined),
    };
    const redis = { duplicate: jest.fn().mockReturnValue(sub) };
    const notifications = { receiveRemote: jest.fn() };
    const service = new NotificationsSseSubscriberService(
      notifications as never,
      redis as never,
    );
    return { service, redis, sub, handlers, notifications };
  }

  it('opens one subscriber connection on the broadcast channel', async () => {
    const { service, redis, sub } = build();

    await service.onModuleInit();

    expect(redis.duplicate).toHaveBeenCalledTimes(1);
    expect(sub.subscribe).toHaveBeenCalledWith(NOTIFICATION_REDIS_CHANNEL);
    await service.onModuleDestroy();
    expect(sub.quit).toHaveBeenCalled();
  });

  it('hands a broadcast from another node to the notifications service', async () => {
    const { service, handlers, notifications } = build();
    await service.onModuleInit();
    const event = { userId: 'u1', notification: { id: 'n1' } };

    handlers.message(NOTIFICATION_REDIS_CHANNEL, JSON.stringify(event));

    expect(notifications.receiveRemote).toHaveBeenCalledWith(event);
  });

  it('ignores another channel and survives a malformed payload', async () => {
    const { service, handlers, notifications } = build();
    await service.onModuleInit();

    handlers.message('other', JSON.stringify({ userId: 'u1' }));
    expect(() =>
      handlers.message(NOTIFICATION_REDIS_CHANNEL, '{not json'),
    ).not.toThrow();

    expect(notifications.receiveRemote).not.toHaveBeenCalled();
  });

  it('does nothing without Redis, and destroying it is safe', async () => {
    const service = new NotificationsSseSubscriberService({} as never);

    await service.onModuleInit();

    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });
});
