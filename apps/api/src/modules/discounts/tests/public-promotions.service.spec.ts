import { DiscountCodeScope, DiscountCodeType } from '@prisma/client';
import { PublicPromotionsService } from '../services/public-promotions.service';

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
    prisma.product.findUnique.mockResolvedValue(product(price, over));
    prisma.product.findMany.mockResolvedValue([product(price, over)]);
    prisma.discountCode.findMany.mockResolvedValue(codes);
  };
  const single = () => service.getPublicProductDeals('p-1');
  const batch = async () =>
    (await service.getBatchProductDeals({ productIds: ['p-1'] }))['p-1'];

  beforeEach(() => {
    prisma = {
      product: { findUnique: jest.fn(), findMany: jest.fn() },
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

      const ids = (await single()).allVouchers.map((v) => v.id);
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
});
