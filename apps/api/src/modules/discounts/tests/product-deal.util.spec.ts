import { DiscountCodeScope, DiscountCodeType } from '@prisma/client';
import {
  buildProductDeals,
  pickBestDeal,
  pickUnlockableDeal,
  rankDeals,
  summarizeDeal,
  type DealCode,
} from '../utils/product-deal.util';

const code = (over: Partial<DealCode> = {}): DealCode => ({
  id: 'c-1',
  code: 'SAVE',
  description: null,
  type: DiscountCodeType.PERCENTAGE,
  scope: DiscountCodeScope.PLATFORM,
  value: 10,
  minOrderAmount: 0,
  maxDiscountAmount: null,
  expiresAt: null,
  autoApply: false,
  minQuantity: 1,
  ...over,
});

const never = () => false;

describe('summarizeDeal', () => {
  it('takes a percentage off and applies the cap', () => {
    const s = summarizeDeal(
      code({ value: 20, maxDiscountAmount: 1500 }),
      10000,
      false,
    );
    expect(s).toMatchObject({
      estimatedSavings: 1500,
      dealPrice: 8500,
      isApplicable: true,
    });
  });

  it('takes a fixed amount off but never more than the price', () => {
    const s = summarizeDeal(
      code({ type: DiscountCodeType.FIXED, value: 1000 }),
      800,
      false,
    );
    expect(s).toMatchObject({ estimatedSavings: 800, dealPrice: 0 });
  });

  it('reads Decimal-like amounts (strings) as numbers', () => {
    const s = summarizeDeal(
      code({ value: '12.5', minOrderAmount: '100' }),
      2000,
      false,
    );
    expect(s.value).toBe(12.5);
    expect(s.estimatedSavings).toBe(250);
  });

  it('is not applicable, and has no deal price, below the minimum spend', () => {
    const s = summarizeDeal(code({ minOrderAmount: 5000 }), 3000, false);
    expect(s).toMatchObject({ isApplicable: false, minOrderShortfall: 2000 });
    expect(s.dealPrice).toBeUndefined();
  });

  it('is not applicable for a quantity offer on a single item, with no shortfall', () => {
    const s = summarizeDeal(code({ minQuantity: 3 }), 3000, false);
    expect(s).toMatchObject({ isApplicable: false, minOrderShortfall: 0 });
  });

  it('carries the first-order flag it was given', () => {
    expect(summarizeDeal(code(), 100, true).isFirstOrderOnly).toBe(true);
  });
});

describe('rankDeals', () => {
  const deal = (id: string, over: Partial<DealCode>, price = 3000) =>
    summarizeDeal(code({ id, ...over }), price, false);

  it('puts available offers first, the biggest saving first', () => {
    const ranked = rankDeals([
      deal('small', { value: 5 }),
      deal('locked', { value: 50, minOrderAmount: 9000 }),
      deal('big', { value: 20 }),
    ]);
    expect(ranked.map((v) => v.id)).toEqual(['big', 'small', 'locked']);
  });

  it('orders the offers still to unlock by the smallest extra spend, not the biggest saving', () => {
    const ranked = rankDeals([
      deal('far', { value: 50, minOrderAmount: 20000 }),
      deal('near', { value: 5, minOrderAmount: 3500 }),
    ]);
    expect(ranked.map((v) => v.id)).toEqual(['near', 'far']);
  });

  it('keeps offers that tie in the order they were given', () => {
    const ranked = rankDeals([
      deal('a', { value: 10 }),
      deal('b', { value: 10 }),
      deal('c', { value: 10 }),
    ]);
    expect(ranked.map((v) => v.id)).toEqual(['a', 'b', 'c']);
  });

  it('does not change the list it was given', () => {
    const input = [deal('x', { value: 5 }), deal('y', { value: 50 })];
    rankDeals(input);
    expect(input.map((v) => v.id)).toEqual(['x', 'y']);
  });
});

describe('pickBestDeal and pickUnlockableDeal', () => {
  const ranked = rankDeals([
    summarizeDeal(code({ id: 'top', value: 30 }), 3000, false),
    summarizeDeal(code({ id: 'second', value: 10 }), 3000, false),
    summarizeDeal(
      code({ id: 'locked', value: 40, minOrderAmount: 6000 }),
      3000,
      false,
    ),
  ]);

  it('picks the available offer that saves most, with a deal price', () => {
    expect(pickBestDeal(ranked, 3000)).toMatchObject({
      id: 'top',
      dealPrice: 2100,
    });
  });

  it('skips an excluded offer (one the shopper has used up) and takes the next', () => {
    const usedTop = (v: { id: string }) => v.id === 'top';
    expect(pickBestDeal(ranked, 3000, usedTop)?.id).toBe('second');
  });

  it('picks nothing when no offer applies', () => {
    const none = rankDeals([
      summarizeDeal(code({ minQuantity: 4 }), 3000, false),
    ]);
    expect(pickBestDeal(none, 3000)).toBeNull();
  });

  it('ignores an offer that would save nothing', () => {
    const zero = rankDeals([summarizeDeal(code({ value: 0 }), 3000, false)]);
    expect(pickBestDeal(zero, 3000)).toBeNull();
  });

  it('picks the offer the shopper is closest to unlocking, with its minimum and shortfall', () => {
    expect(pickUnlockableDeal(ranked)).toMatchObject({
      id: 'locked',
      minOrderAmount: 6000,
      minOrderShortfall: 3000,
    });
    expect(pickUnlockableDeal(ranked, (v) => v.id === 'locked')).toBeNull();
  });
});

describe('buildProductDeals', () => {
  it('returns the ranked list with the best and the unlockable pick', () => {
    const deals = buildProductDeals(
      [
        code({ id: 'locked', value: 40, minOrderAmount: 6000 }),
        code({ id: 'ok', value: 10 }),
      ],
      3000,
      never,
    );
    expect(deals.allVouchers.map((v) => v.id)).toEqual(['ok', 'locked']);
    expect(deals.bestDiscount?.id).toBe('ok');
    expect(deals.unlockableDiscount?.id).toBe('locked');
  });

  it('is empty for a product with no codes', () => {
    expect(buildProductDeals([], 3000, never)).toEqual({
      allVouchers: [],
      bestDiscount: null,
      unlockableDiscount: null,
    });
  });
});
