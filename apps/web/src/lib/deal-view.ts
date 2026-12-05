import type { ProductVoucherSummaryDto, PublicProductDealDto } from "@/api/dto/discount";

/**
 * The guest view of a product's deals, made safe to show a signed-in customer until their own view
 * arrives.
 *
 * The server draws the page for a guest. A returning customer must not be offered a first-order-only
 * deal, and an offer they have used up is only known once their own answer comes back. So until then
 * their screen shows the guest view without the first-order offers, and the best and nearest-to-unlock
 * offers are picked again from what is left, the same way the api picks them (the list arrives ranked).
 * A card's deal has no list to pick from, so a first-order deal is simply dropped there.
 */
export function safeDealForSignedInViewer<T extends Partial<PublicProductDealDto>>(deal: T): T {
  if (Array.isArray(deal.allVouchers)) {
    const allVouchers = deal.allVouchers.filter((v: ProductVoucherSummaryDto) => !v.isFirstOrderOnly);
    const best = allVouchers.find((v) => v.isApplicable && v.estimatedSavings > 0);
    const unlock = allVouchers.find((v) => !v.isApplicable && v.estimatedSavings > 0);
    return {
      ...deal,
      allVouchers,
      bestDiscount: best ? { ...best, dealPrice: best.dealPrice ?? 0 } : null,
      unlockableDiscount: unlock
        ? { ...unlock, minOrderAmount: unlock.minOrderAmount, minOrderShortfall: unlock.minOrderShortfall ?? 0 }
        : null,
    };
  }
  return {
    ...deal,
    bestDiscount: deal.bestDiscount?.isFirstOrderOnly ? null : (deal.bestDiscount ?? null),
    unlockableDiscount: deal.unlockableDiscount?.isFirstOrderOnly ? null : (deal.unlockableDiscount ?? null),
  };
}

/** The same for a whole shelf of cards, keyed by product id. */
export function safeDealsForSignedInViewer<T extends Partial<PublicProductDealDto>>(
  deals: Record<string, T>,
): Record<string, T> {
  return Object.fromEntries(Object.entries(deals).map(([id, deal]) => [id, safeDealForSignedInViewer(deal)]));
}
