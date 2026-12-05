import { DiscountCodeScope, DiscountCodeType } from '@prisma/client';
import {
  PRODUCT_OFFERS_CACHE_SECONDS,
  PublicPromotionsService,
  cacheSecondsUntilFirstExpiry,
  hasExpired,
} from '../services/public-promotions.service';

type Code = Record<string, unknown>;

const code = (over: Code = {}): Code => ({
  id: 'c-1',
  code: 'SAVE',
  description: null,
  type: DiscountCodeType.PERCENTAGE,
  value: '10',
  scope: DiscountCodeScope.PLATFORM,
  minOrderAmount: '0',
  maxDiscountAmount: null,
  expiresAt: null,
  autoApply: false,
  minQuantity: 1,
  usageLimit: null,
  usageCount: 0,
  platformwide: true,
  vendorId: null,
  applicableProductIds: [],
  applicableCategoryIds: [],
  firstOrderOnly: false,
  ...over,
});

const product = (price: string, over: Code = {}) => ({
  id: 'p-1',
  vendorId: 'v-1',
  categoryId: 'cat-1',
  category: { parentId: null },
  price,
  isActive: true,
  isDeleted: false,
  ...over,
});

describe('PublicPromotionsService product deals', () => {
  let prisma: any;
  let firstOrder: { hasPriorOrders: jest.Mock };
  let service: PublicPromotionsService;

  const setup = (price: string, codes: Code[], over: Code = {}) => {
    // The database already leaves out inactive and deleted products.
    prisma.product.findMany.mockResolvedValue(
      over.isActive === false || over.isDeleted === true
        ? []
        : [product(price, over)],
    );
    // The offers query has no id filter; the "used up by this customer" lookup filters by ids and
    // finds nothing here, because no code has a per-customer limit.
    prisma.discountCode.findMany.mockImplementation((args: any) =>
      Promise.resolve(args?.where?.id ? [] : codes),
    );
  };
  // The product page asks for one id with every offer; the cards ask for ids without them.
  const single = async () =>
    (
      await service.getProductDeals(['p-1'], undefined, {
        includeVouchers: true,
      })
    )['p-1'];
  const batch = async () => (await service.getProductDeals(['p-1']))['p-1'];

  beforeEach(() => {
    prisma = {
      product: { findMany: jest.fn() },
      discountCode: { findMany: jest.fn() },
      discountCodeUserUsage: { findMany: jest.fn().mockResolvedValue([]) },
    };
    firstOrder = { hasPriorOrders: jest.fn().mockResolvedValue(false) };
    service = new PublicPromotionsService(prisma, firstOrder as never);
  });

  describe('the savings maths', () => {
    it('takes a percentage off, capped by the most it may save', async () => {
      setup('10000', [code({ value: '20', maxDiscountAmount: '1500' })]);

      for (const best of [
        (await single()).bestDiscount,
        (await batch()).bestDiscount,
      ]) {
        expect(best).toMatchObject({ estimatedSavings: 1500, dealPrice: 8500 });
      }
    });

    it('a fixed amount can never take more than the price', async () => {
      setup('800', [code({ type: DiscountCodeType.FIXED, value: '1000' })]);

      for (const best of [
        (await single()).bestDiscount,
        (await batch()).bestDiscount,
      ]) {
        expect(best).toMatchObject({ estimatedSavings: 800, dealPrice: 0 });
      }
    });

    it('rounds to whole kobo', async () => {
      setup('999.99', [code({ value: '15' })]);

      const best = (await single()).bestDiscount;
      expect(best?.estimatedSavings).toBe(150);
      expect(best?.dealPrice).toBe(849.99);
    });
  });

  describe('what counts as available now', () => {
    it('an offer with a minimum spend the price does not reach is only unlockable', async () => {
      setup('3000', [code({ value: '10', minOrderAmount: '5000' })]);

      for (const deals of [await single(), await batch()]) {
        expect(deals.bestDiscount).toBeNull();
        expect(deals.unlockableDiscount).toMatchObject({
          minOrderAmount: 5000,
          minOrderShortfall: 2000,
        });
      }
    });

    it('a "buy 3 or more" offer cannot apply to one item', async () => {
      setup('3000', [code({ minQuantity: 3 })]);

      for (const deals of [await single(), await batch()]) {
        expect(deals.bestDiscount).toBeNull();
      }
    });

    it('hides an offer whose total usage limit is used up', async () => {
      setup('3000', [code({ usageLimit: 5, usageCount: 5 })]);

      expect((await single()).allVouchers).toHaveLength(0);
      expect((await batch()).bestDiscount).toBeNull();
    });

    it('hides a first-order-only offer from someone who has ordered before', async () => {
      firstOrder.hasPriorOrders.mockResolvedValue(true);
      setup('3000', [code({ firstOrderOnly: true })]);

      expect((await single()).allVouchers).toHaveLength(0);
      expect((await batch()).bestDiscount).toBeNull();
    });

    it('shows nothing for a product that is inactive or deleted', async () => {
      setup('3000', [code()], { isActive: false });

      const deals = await single();
      expect(deals).toMatchObject({ bestDiscount: null, allVouchers: [] });
    });
  });

  describe('which offer wins', () => {
    it('the best deal is the one that saves the most', async () => {
      setup('10000', [
        code({ id: 'small', code: 'SMALL', value: '5' }),
        code({ id: 'big', code: 'BIG', value: '25' }),
        code({ id: 'mid', code: 'MID', value: '10' }),
      ]);

      expect((await single()).bestDiscount?.id).toBe('big');
      expect((await batch()).bestDiscount?.id).toBe('big');
    });

    it('lists available offers first, biggest saving first, then the ones still to unlock', async () => {
      setup('3000', [
        code({ id: 'locked', value: '50', minOrderAmount: '9000' }),
        code({ id: 'ok-small', value: '5' }),
        code({ id: 'ok-big', value: '20' }),
      ]);

      const ids = ((await single()).allVouchers ?? []).map((v) => v.id);
      expect(ids).toEqual(['ok-big', 'ok-small', 'locked']);
    });
  });

  describe('the product page and the product card agree', () => {
    // The page asks for one product; the cards ask for a batch. They must tell the shopper the same
    // thing, so each scenario is put to both and the answers compared.
    const scenarios: Array<[string, string, Code[]]> = [
      [
        'one clear winner',
        '10000',
        [code({ id: 'a', value: '5' }), code({ id: 'b', value: '30' })],
      ],
      [
        'the offer nearest to unlocking is not the one that saves most',
        '3000',
        [
          // Saves a lot but needs a big extra spend...
          code({ id: 'far', value: '50', minOrderAmount: '20000' }),
          // ...this one is close to unlocking.
          code({ id: 'near', value: '5', minOrderAmount: '3500' }),
        ],
      ],
      [
        'an applicable offer and a locked one',
        '3000',
        [
          code({ id: 'ok', value: '10' }),
          code({ id: 'locked', value: '40', minOrderAmount: '6000' }),
        ],
      ],
      [
        'two offers that save exactly the same',
        '10000',
        [
          code({ id: 'first', code: 'FIRST', value: '10' }),
          code({
            id: 'second',
            code: 'SECOND',
            type: DiscountCodeType.FIXED,
            value: '1000',
          }),
        ],
      ],
      ['nothing applies', '3000', [code({ minQuantity: 4 })]],
    ];

    it.each(scenarios)('%s', async (_name, price, codes) => {
      setup(price, codes);

      const page = await single();
      const card = await batch();

      expect(card.bestDiscount?.id ?? null).toBe(page.bestDiscount?.id ?? null);
      expect(card.bestDiscount?.dealPrice ?? null).toBe(
        page.bestDiscount?.dealPrice ?? null,
      );
      expect(card.unlockableDiscount?.id ?? null).toBe(
        page.unlockableDiscount?.id ?? null,
      );
    });
  });

  describe('one route for one product or many', () => {
    it('leaves the offer list out unless it is asked for', async () => {
      setup('3000', [code()]);

      const cards = await service.getProductDeals(['p-1']);
      const page = await service.getProductDeals(['p-1'], undefined, {
        includeVouchers: true,
      });

      expect('allVouchers' in cards['p-1']).toBe(false);
      expect(page['p-1'].allVouchers).toHaveLength(1);
    });

    it('prices a whole shelf with one product query and one offer query', async () => {
      prisma.product.findMany.mockResolvedValue([
        product('1000', { id: 'p-1' }),
        product('2000', { id: 'p-2' }),
        product('3000', { id: 'p-3' }),
      ]);
      prisma.discountCode.findMany.mockResolvedValue([code({ value: '10' })]);

      const deals = await service.getProductDeals(['p-1', 'p-2', 'p-3']);

      expect(Object.keys(deals)).toEqual(['p-1', 'p-2', 'p-3']);
      expect(deals['p-2'].bestDiscount).toMatchObject({ dealPrice: 1800 });
      expect(prisma.product.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.discountCode.findMany).toHaveBeenCalledTimes(1);
    });

    it('answers for a product that does not exist or is not sold with no offers', async () => {
      prisma.product.findMany.mockResolvedValue([]);

      const deals = await service.getProductDeals(['gone'], undefined, {
        includeVouchers: true,
      });

      expect(deals.gone).toEqual({
        productId: 'gone',
        bestDiscount: null,
        unlockableDiscount: null,
        allVouchers: [],
      });
    });

    it('asks about each product once however often the id is repeated', async () => {
      setup('3000', [code()]);

      const deals = await service.getProductDeals(['p-1', 'p-1', 'p-1']);

      expect(Object.keys(deals)).toEqual(['p-1']);
    });
  });

  describe('the cache is shared by every caller and every customer', () => {
    const withCache = () => {
      const store = new Map<string, unknown>();
      const cache = {
        get: jest.fn((key: string) => Promise.resolve(store.get(key))),
        set: jest.fn((key: string, value: unknown) => {
          store.set(key, value);
          return Promise.resolve();
        }),
      };
      service = new PublicPromotionsService(
        prisma,
        firstOrder as never,
        cache as never,
      );
      return cache;
    };

    it('a second ask, from the page or a card, costs no database query', async () => {
      setup('3000', [code()]);
      withCache();

      await service.getProductDeals(['p-1']);
      prisma.product.findMany.mockClear();
      prisma.discountCode.findMany.mockClear();
      await service.getProductDeals(['p-1'], undefined, {
        includeVouchers: true,
      });

      expect(prisma.product.findMany).not.toHaveBeenCalled();
      expect(prisma.discountCode.findMany).not.toHaveBeenCalled();
    });

    it('a first-order offer cached for a new customer is still hidden from a returning one', async () => {
      setup('3000', [code({ firstOrderOnly: true })]);
      withCache();

      firstOrder.hasPriorOrders.mockResolvedValue(false);
      const newcomer = await service.getProductDeals(['p-1'], 'u-new');
      firstOrder.hasPriorOrders.mockResolvedValue(true);
      const returning = await service.getProductDeals(['p-1'], 'u-old');

      expect(newcomer['p-1'].bestDiscount).not.toBeNull();
      expect(returning['p-1'].bestDiscount).toBeNull();
    });

    it('an offer a customer has used up is flagged for them and never counts as the best deal', async () => {
      setup('10000', [
        code({ id: 'used', code: 'USED', value: '30', perUserUsageLimit: 1 }),
        code({ id: 'fresh', code: 'FRESH', value: '10' }),
      ]);
      prisma.discountCode.findMany.mockImplementation((args: any) =>
        Promise.resolve(
          args?.where?.id
            ? [{ id: 'used', perUserUsageLimit: 1 }]
            : [
                code({ id: 'used', code: 'USED', value: '30' }),
                code({ id: 'fresh', code: 'FRESH', value: '10' }),
              ],
        ),
      );
      prisma.discountCodeUserUsage.findMany.mockResolvedValue([
        { discountCodeId: 'used', usageCount: 1 },
      ]);

      const deals = await service.getProductDeals(['p-1'], 'u-1', {
        includeVouchers: true,
      });

      expect(deals['p-1'].bestDiscount?.id).toBe('fresh');
      expect(
        deals['p-1'].allVouchers?.map((v) => [v.id, !!v.usedByYou]),
      ).toEqual([
        ['fresh', false],
        ['used', true],
      ]);
    });
  });

  describe('offers only show while their campaign is running', () => {
    const inMinutes = (m: number) => new Date(Date.now() + m * 60_000);

    it('an offer that has expired since it was cached disappears from the answer, used or not', async () => {
      const store = new Map<string, unknown>();
      const cache = {
        get: jest.fn((key: string) => Promise.resolve(store.get(key))),
        set: jest.fn((key: string, value: unknown) => {
          store.set(key, value);
          return Promise.resolve();
        }),
      };
      setup('10000', [
        code({
          id: 'ending',
          code: 'ENDING',
          value: '30',
          expiresAt: inMinutes(1),
        }),
        code({ id: 'ongoing', code: 'ONGOING', value: '10' }),
      ]);
      service = new PublicPromotionsService(
        prisma,
        firstOrder as never,
        cache as never,
      );

      const before = await service.getProductDeals(['p-1'], undefined, {
        includeVouchers: true,
      });
      expect(before['p-1'].allVouchers?.map((v) => v.id)).toEqual([
        'ending',
        'ongoing',
      ]);

      // Two minutes later, with the same cached entry: nothing fired when the offer ended.
      jest.useFakeTimers({ now: Date.now() + 2 * 60_000 });
      try {
        const after = await service.getProductDeals(['p-1'], undefined, {
          includeVouchers: true,
        });
        expect(after['p-1'].allVouchers?.map((v) => v.id)).toEqual(['ongoing']);
        expect(after['p-1'].bestDiscount?.id).toBe('ongoing');
      } finally {
        jest.useRealTimers();
      }
    });

    it('is cached no longer than until the first offer on the product expires', async () => {
      const cache = {
        get: jest.fn().mockResolvedValue(undefined),
        set: jest.fn().mockResolvedValue(undefined),
      };
      setup('3000', [code({ expiresAt: inMinutes(1) })]);
      service = new PublicPromotionsService(
        prisma,
        firstOrder as never,
        cache as never,
      );

      await service.getProductDeals(['p-1']);

      const seconds = cache.set.mock.calls[0][2] as number;
      expect(seconds).toBeLessThanOrEqual(60);
      expect(seconds).toBeGreaterThan(0);
    });
  });
});

describe('offer cache helpers', () => {
  const now = Date.parse('2026-12-05T12:00:00Z');

  it('hasExpired treats no expiry as running and an expiry at or before now as ended', () => {
    expect(hasExpired(null, now)).toBe(false);
    expect(hasExpired(undefined, now)).toBe(false);
    expect(hasExpired(new Date(now + 1000), now)).toBe(false);
    expect(hasExpired(new Date(now), now)).toBe(true);
    expect(hasExpired('2026-12-05T11:59:59Z', now)).toBe(true);
  });

  it('keeps the usual lifetime when nothing expires soon', () => {
    expect(cacheSecondsUntilFirstExpiry([], now)).toBe(
      PRODUCT_OFFERS_CACHE_SECONDS,
    );
    expect(
      cacheSecondsUntilFirstExpiry(
        [{ expiresAt: null }, { expiresAt: new Date(now + 3_600_000) }],
        now,
      ),
    ).toBe(PRODUCT_OFFERS_CACHE_SECONDS);
  });

  it('shortens it to the first expiry and never goes below one second', () => {
    expect(
      cacheSecondsUntilFirstExpiry(
        [
          { expiresAt: new Date(now + 45_000) },
          { expiresAt: new Date(now + 90_000) },
        ],
        now,
      ),
    ).toBe(45);
    expect(
      cacheSecondsUntilFirstExpiry([{ expiresAt: new Date(now - 5000) }], now),
    ).toBe(1);
  });
});
