import { ROLE } from '@prisma/client';
import { IS_OPTIONAL_AUTH_KEY } from '@api/common/decorators/optional-auth.decorator';
import { IS_PUBLIC_KEY } from '@api/common/decorators/public.decorator';
import { ROLES_KEY } from '@api/common/decorators/role.decorator';
import { RecommendationsController } from '../controllers/recommendations.controller';

const HEADERS_METADATA = '__headers__';

describe('RecommendationsController', () => {
  const service = {
    forYou: jest.fn().mockResolvedValue('for-you'),
    searchDiscover: jest.fn().mockResolvedValue('search'),
    goodPlaceToStart: jest.fn().mockResolvedValue('start'),
    recentlyViewed: jest.fn().mockResolvedValue('recent'),
    dismissProduct: jest.fn().mockResolvedValue('dismissed'),
    claimRecentlyViewed: jest.fn().mockResolvedValue('claimed'),
    following: jest.fn().mockResolvedValue('following'),
    discoverStores: jest.fn().mockResolvedValue('stores'),
    discover: jest.fn().mockResolvedValue('discover'),
    related: jest.fn().mockResolvedValue('related'),
  };
  const controller = new RecommendationsController(service as never);
  const proto = RecommendationsController.prototype as unknown as Record<
    string,
    () => unknown
  >;
  const meta = (key: string, method: string) =>
    Reflect.getMetadata(key, proto[method]);

  beforeEach(() => jest.clearAllMocks());

  describe('delegation', () => {
    it.each([
      ['forYou', 'forYou'],
      ['searchDiscover', 'searchDiscover'],
      ['goodPlaceToStart', 'goodPlaceToStart'],
      ['recentlyViewed', 'recentlyViewed'],
      ['discoverStores', 'discoverStores'],
    ] as const)(
      '%s hands the user, session and visitor ids to the service',
      async (method, serviceMethod) => {
        const result = await (controller as any)[method]('u1', 's1', 'v1');

        expect(service[serviceMethod]).toHaveBeenCalledWith('u1', 's1', 'v1');
        expect(result).toBeDefined();
      },
    );

    it('notInterested sends the product with whoever is asking', async () => {
      await controller.notInterested(
        { productId: 'p1', sessionId: 's1', visitorId: 'v1' },
        'u1',
      );

      expect(service.dismissProduct).toHaveBeenCalledWith({
        productId: 'p1',
        userId: 'u1',
        sessionId: 's1',
        visitorId: 'v1',
      });
    });

    it('claimRecentlyViewed links the guest history of the browser to the signed-in user', async () => {
      await controller.claimRecentlyViewed('u1', { visitorId: 'v1' });

      expect(service.claimRecentlyViewed).toHaveBeenCalledWith('u1', 'v1');
    });

    it('following, discover and related call the service with their own arguments', async () => {
      await controller.following('u1');
      await controller.discover();
      await controller.related('p1');

      expect(service.following).toHaveBeenCalledWith('u1');
      expect(service.discover).toHaveBeenCalledWith();
      expect(service.related).toHaveBeenCalledWith('p1');
    });
  });

  describe('who may call what', () => {
    it.each(['discover', 'related'])('%s is public', (method) => {
      expect(meta(IS_PUBLIC_KEY, method)).toBe(true);
    });

    it.each([
      'forYou',
      'searchDiscover',
      'goodPlaceToStart',
      'recentlyViewed',
      'notInterested',
      'discoverStores',
    ])('%s works for guests and signed-in users', (method) => {
      expect(meta(IS_OPTIONAL_AUTH_KEY, method)).toBe(true);
    });

    it.each(['claimRecentlyViewed', 'following'])(
      '%s is for signed-in customers only',
      (method) => {
        expect(meta(ROLES_KEY, method)).toEqual([ROLE.USER]);
      },
    );
  });

  describe('shared caching', () => {
    it.each(['discover', 'related'])(
      '%s may be reused briefly by browsers, because it is the same for everyone',
      (method) => {
        const headers = meta(HEADERS_METADATA, method) as Array<{
          name: string;
          value: string;
        }>;

        expect(headers).toContainEqual({
          name: 'Cache-Control',
          value: 'public, max-age=30, stale-while-revalidate=120',
        });
      },
    );
  });

  describe('caching', () => {
    it.each([
      'forYou',
      'searchDiscover',
      'goodPlaceToStart',
      'recentlyViewed',
      'notInterested',
      'following',
      'discoverStores',
    ])('%s is never stored by a browser or proxy', (method) => {
      const headers = meta(HEADERS_METADATA, method) as Array<{
        name: string;
        value: string;
      }>;

      expect(headers).toContainEqual({
        name: 'Cache-Control',
        value: 'private, no-store',
      });
    });
  });
});
