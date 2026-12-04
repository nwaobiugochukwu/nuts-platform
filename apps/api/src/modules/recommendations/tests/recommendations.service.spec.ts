import { RecommendationsService } from '../services/recommendations.service';

describe('RecommendationsService', () => {
  const part = (...methods: string[]) =>
    Object.fromEntries(methods.map((m) => [m, jest.fn().mockResolvedValue(m)]));

  const popular = part('discover');
  const feed = part(
    'forYou',
    'dismissProduct',
    'recentlyViewed',
    'claimRecentlyViewed',
    'following',
  );
  const search = part('searchDiscover');
  const stores = part('discoverStores');
  const related = part('related');
  const start = part('picks');
  const service = new RecommendationsService(
    popular as never,
    feed as never,
    search as never,
    stores as never,
    related as never,
    start as never,
  );

  it.each([
    ['discover', popular, 'discover', []],
    ['forYou', feed, 'forYou', ['u1', 's1', 'v1']],
    ['dismissProduct', feed, 'dismissProduct', ['u1', 'p1']],
    ['recentlyViewed', feed, 'recentlyViewed', ['u1']],
    ['claimRecentlyViewed', feed, 'claimRecentlyViewed', ['u1', 'v1']],
    ['following', feed, 'following', ['u1']],
    ['searchDiscover', search, 'searchDiscover', ['rice']],
    ['goodPlaceToStart', start, 'picks', ['u1', 's1']],
    ['discoverStores', stores, 'discoverStores', ['u1']],
    ['related', related, 'related', ['p1']],
  ] as const)(
    '%s passes its arguments to the focused service and returns its answer',
    async (method, target, targetMethod, args) => {
      const result = await (service as any)[method](...args);

      expect(target[targetMethod]).toHaveBeenCalledWith(...args);
      expect(result).toBe(targetMethod);
    },
  );
});
