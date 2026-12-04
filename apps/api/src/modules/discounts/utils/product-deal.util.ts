import { DiscountCodeType, type DiscountCode } from '@prisma/client';
import type { ProductVoucherSummaryDto } from '../dto';

/**
 * The one place that turns discount codes into the deal a shopper is shown for a product.
 *
 * The product page (all offers on one product) and the product cards (the best offer on each of up
 * to a hundred products) used to compute this separately and disagreed in two ways: which offer to
 * advertise as "add ₦X to unlock", and how ties were broken. Both now call these functions, so the
 * price on a card is the price on the page.
 */

/** The fields of a discount code the deal maths needs. Amounts may be Prisma Decimals. */
export type DealCode = Pick<
  DiscountCode,
  | 'id'
  | 'code'
  | 'description'
  | 'type'
  | 'scope'
  | 'expiresAt'
  | 'autoApply'
  | 'minQuantity'
> & {
  value: { toString(): string } | number | string;
  minOrderAmount: { toString(): string } | number | string;
  maxDiscountAmount: { toString(): string } | number | string | null;
};

export type BestDeal = ProductVoucherSummaryDto & { dealPrice: number };
export type UnlockableDeal = ProductVoucherSummaryDto & {
  minOrderAmount: number;
  minOrderShortfall: number;
};

const roundMoney = (amount: number): number => Math.round(amount * 100) / 100;

/** What one code would do for a product at this price, and whether it applies right now. */
export function summarizeDeal(
  c: DealCode,
  price: number,
  isFirstOrderOnly: boolean,
): ProductVoucherSummaryDto {
  const value = Number(c.value);
  const minOrder = Number(c.minOrderAmount);
  const spendMet = price >= minOrder || minOrder <= 0;
  // "Buy 3+" offers cannot apply to one item, so they are shown as conditional.
  const meetsMinSpend = spendMet && (c.minQuantity ?? 1) <= 1;
  const shortfall = spendMet ? 0 : Math.max(0, minOrder - price);

  let savings: number;
  if (c.type === DiscountCodeType.PERCENTAGE) {
    savings = (price * value) / 100;
    if (c.maxDiscountAmount) {
      savings = Math.min(savings, Number(c.maxDiscountAmount));
    }
  } else {
    savings = Math.min(price, value);
  }

  return {
    id: c.id,
    code: c.code,
    description: c.description,
    type: c.type,
    value,
    scope: c.scope,
    minOrderAmount: minOrder,
    maxDiscountAmount: c.maxDiscountAmount ? Number(c.maxDiscountAmount) : null,
    estimatedSavings: roundMoney(savings),
    dealPrice: meetsMinSpend
      ? Math.max(0, roundMoney(price - savings))
      : undefined,
    isApplicable: meetsMinSpend,
    minOrderShortfall: roundMoney(shortfall),
    expiresAt: c.expiresAt,
    isFirstOrderOnly,
    autoApply: c.autoApply,
    minQuantity: c.minQuantity,
  };
}

/**
 * Offers in the order a shopper should see them: those that apply now first, the biggest saving
 * first; then the ones still to unlock, the smallest extra spend first (the nearest to unlocking),
 * then by saving. The sort is stable, so offers that tie keep the order they were given in.
 */
export function rankDeals(
  vouchers: ProductVoucherSummaryDto[],
): ProductVoucherSummaryDto[] {
  return [...vouchers].sort((a, b) => {
    if (a.isApplicable && !b.isApplicable) return -1;
    if (!a.isApplicable && b.isApplicable) return 1;
    if (a.isApplicable && b.isApplicable) {
      return b.estimatedSavings - a.estimatedSavings;
    }
    const diff = (a.minOrderShortfall ?? 0) - (b.minOrderShortfall ?? 0);
    if (diff !== 0) return diff;
    return b.estimatedSavings - a.estimatedSavings;
  });
}

/** The ranked offer that applies now and saves something, skipping any `exclude` accepts. */
export function pickBestDeal(
  ranked: ProductVoucherSummaryDto[],
  price: number,
  exclude: (v: ProductVoucherSummaryDto) => boolean = () => false,
): BestDeal | null {
  const top = ranked.find(
    (v) => !exclude(v) && v.isApplicable && v.estimatedSavings > 0,
  );
  if (!top) return null;
  return {
    ...top,
    dealPrice:
      top.dealPrice ?? Math.max(0, roundMoney(price - top.estimatedSavings)),
  };
}

/** The ranked offer the shopper is closest to unlocking, skipping any `exclude` accepts. */
export function pickUnlockableDeal(
  ranked: ProductVoucherSummaryDto[],
  exclude: (v: ProductVoucherSummaryDto) => boolean = () => false,
): UnlockableDeal | null {
  const top = ranked.find(
    (v) => !exclude(v) && !v.isApplicable && v.estimatedSavings > 0,
  );
  if (!top) return null;
  return {
    ...top,
    minOrderAmount: top.minOrderAmount,
    minOrderShortfall: top.minOrderShortfall ?? 0,
  };
}

/** Everything a product page needs for one product; a card keeps only the two picks. */
export function buildProductDeals(
  codes: Array<DealCode & { firstOrderOnly?: boolean }>,
  price: number,
  isFirstOrderOnly: (code: { firstOrderOnly?: boolean }) => boolean,
): {
  allVouchers: ProductVoucherSummaryDto[];
  bestDiscount: BestDeal | null;
  unlockableDiscount: UnlockableDeal | null;
} {
  const allVouchers = rankDeals(
    codes.map((c) => summarizeDeal(c, price, isFirstOrderOnly(c))),
  );
  return {
    allVouchers,
    bestDiscount: pickBestDeal(allVouchers, price),
    unlockableDiscount: pickUnlockableDeal(allVouchers),
  };
}
