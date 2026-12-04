import { PersonalizedFeedWarmerService } from '../services/personalized-feed-warmer.service';

describe('PersonalizedFeedWarmerService', () => {
  const build = () => {
    const refresh = { registerWarmer: jest.fn() };
    const feed = { forYou: jest.fn().mockResolvedValue([]) };
    const service = new PersonalizedFeedWarmerService(
      feed as never,
      refresh as never,
    );
    return { service, refresh, feed };
  };

  it('registers how to recompute a feed with the refresh service', () => {
    const { service, refresh } = build();

    service.onModuleInit();

    expect(refresh.registerWarmer).toHaveBeenCalledTimes(1);
  });

  it('recomputes the feed for the shopper it is given, with ids passed through', async () => {
    const { service, refresh, feed } = build();
    service.onModuleInit();
    const warm = refresh.registerWarmer.mock.calls[0][0] as (
      actor: unknown,
    ) => Promise<unknown>;

    await warm({ userId: 'u1', sessionId: 's1', visitorId: null });

    expect(feed.forYou).toHaveBeenCalledWith('u1', 's1', undefined);
  });

  it('works without the refresh service at all (it is optional)', () => {
    const service = new PersonalizedFeedWarmerService({} as never);

    expect(() => service.onModuleInit()).not.toThrow();
  });
});
