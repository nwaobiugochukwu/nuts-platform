import { Injectable, Logger, Optional } from '@nestjs/common';

import { DiscountCodeScope, DiscountCodeType } from '@prisma/client';

import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { CacheService } from '@api/infrastructure/cache/cache.service';
import { isProductEligible } from '../utils/discount-eligibility.util';

import {
  ProductVoucherSummaryDto,
  PublicPlatformPromoDto,
  PublicProductDealDto,
} from '../dto';

import { isFirstOrderOnlyDiscount } from '../utils/first-order.util';
import { FirstOrderEligibilityService } from './first-order-eligibility.service';
import {
  buildProductDeals,
  pickBestDeal,
  pickUnlockableDeal,
} from '../utils/product-deal.util';

/**
 * What the storefront shows shoppers about offers: the platform's current campaigns, and the deals
 * on a product or a batch of products. Read-only, cached, and personalised only in what it hides
 * (a first-order offer for someone who has ordered, an offer the shopper has used up).
 */
@Injectable()
export class PublicPromotionsService {
  private readonly logger = new Logger(PublicPromotionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly firstOrder: FirstOrderEligibilityService,
    @Optional() private readonly cacheService?: CacheService,
  ) {}

  // ============================================================
  // PUBLIC STOREFRONT PROMOTIONS & DEALS
  // ============================================================

  /**
   * Discounts this customer has already used the maximum number of times
   * (`perUserUsageLimit`). Storefront surfaces hide them for that customer: a
   * "10% OFF" chip or a "with CODE" hint for an offer they can no longer use is noise,
   * and the claim/checkout rules would refuse it anyway.
   */
  async findExhaustedCodeIds(
    userId: string | undefined,
    codeIds: string[],
  ): Promise<Set<string>> {
    if (!userId || codeIds.length === 0) return new Set();
    const [codes, usages] = await Promise.all([
      this.prisma.discountCode.findMany({
        where: { id: { in: codeIds }, perUserUsageLimit: { not: null } },
        select: { id: true, perUserUsageLimit: true },
      }),
      this.prisma.discountCodeUserUsage.findMany({
        where: { userId, discountCodeId: { in: codeIds } },
        select: { discountCodeId: true, usageCount: true },
      }),
    ]);
    const used = new Map(usages.map((u) => [u.discountCodeId, u.usageCount]));
    return new Set(
      codes
        .filter((c) => (used.get(c.id) ?? 0) >= (c.perUserUsageLimit ?? 0))
        .map((c) => c.id),
    );
  }

  async getPublicPlatformPromos(
    userId?: string,
  ): Promise<PublicPlatformPromoDto[]> {
    const fetcher = async () => {
      const now = new Date();
      const upcomingThreshold = new Date(
        now.getTime() + 7 * 24 * 60 * 60 * 1000,
      );
      const codes = await this.prisma.discountCode.findMany({
        where: {
          isActive: true,
          deletedAt: null,
          scope: DiscountCodeScope.PLATFORM,
          AND: [
            {
              OR: [
                { startsAt: null },
                { startsAt: { lte: upcomingThreshold } },
              ],
            },
            { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          ],
        },
        orderBy: [{ createdAt: 'desc' }],
        take: 100,
      });

      // Exhausted codes are removed BEFORE the display limit so they can never
      // crowd valid codes out of the banner. Percent offers rank above fixed
      // ones (their raw numbers are not comparable), then by size.
      const rankValue = (c: (typeof codes)[number]) =>
        (c.type === DiscountCodeType.PERCENTAGE ? 1_000_000 : 0) +
        Number(c.value);
      const started = (c: (typeof codes)[number]) =>
        c.startsAt === null || c.startsAt <= now ? 0 : 1;

      return codes
        .filter((c) => c.usageLimit === null || c.usageCount < c.usageLimit)
        .sort(
          (a, b) =>
            started(a) - started(b) ||
            // A welcome offer for first-time shoppers never outranks the
            // campaigns everyone can use.
            Number(isFirstOrderOnlyDiscount(a)) -
              Number(isFirstOrderOnlyDiscount(b)) ||
            rankValue(b) - rankValue(a) ||
            b.createdAt.getTime() - a.createdAt.getTime(),
        )
        .slice(0, 10)
        .map((c) => ({
          id: c.id,
          code: c.code,
          description: c.description,
          type: c.type,
          value: Number(c.value),
          maxDiscountAmount: c.maxDiscountAmount
            ? Number(c.maxDiscountAmount)
            : null,
          minOrderAmount: Number(c.minOrderAmount),
          startsAt: c.startsAt,
          expiresAt: c.expiresAt,
          isFirstOrderOnly: isFirstOrderOnlyDiscount(c),
          autoApply: c.autoApply,
        }));
    };

    const promos = this.cacheService
      ? await this.cacheService.wrap(
          'discounts:platform-promos:v3',
          120,
          fetcher,
        )
      : await fetcher();
    const visible = (await this.firstOrder.hasPriorOrders(userId))
      ? promos.filter((promo) => !promo.isFirstOrderOnly)
      : promos;
    const exhausted = await this.findExhaustedCodeIds(
      userId,
      visible.map((promo) => promo.id),
    );
    if (exhausted.size === 0) return visible;
    // Keep them (a vanishing banner looks like a bug) but flag them so the storefront can
    // tag the offer as used instead of offering it; used offers go last.
    return visible
      .map((promo) => ({ ...promo, usedByYou: exhausted.has(promo.id) }))
      .sort((a, b) => Number(a.usedByYou) - Number(b.usedByYou));
  }

  /**
   * The deals on one or many products: the best offer right now, the offer nearest to unlocking,
   * and (when asked) every offer on the product. One method serves the product page (one id, all
   * offers) and the cards on every list and shelf (up to a hundred ids, best offer only), so the
   * price on a card is always the price on the page.
   *
   * Each product's offers are cached once for everybody (`discounts:deal:v6:<id>`); what is
   * personal to the viewer (a first-order offer after their first order, an offer they have used
   * up) is applied afterwards, so one cache entry serves every customer and every caller.
   */
  async getProductDeals(
    productIds: string[],
    userId?: string,
    options: { includeVouchers?: boolean } = {},
  ): Promise<Record<string, PublicProductDealDto>> {
    const ids = [...new Set(productIds)];
    if (ids.length === 0) return {};

    const offers = await this.loadProductOffers(ids);
    const now = Date.now();

    const hasPriorOrders = await this.firstOrder.hasPriorOrders(userId);
    const voucherIds = new Set<string>();
    for (const offer of offers.values()) {
      for (const voucher of offer.allVouchers) voucherIds.add(voucher.id);
    }
    const exhausted = await this.findExhaustedCodeIds(userId, [...voucherIds]);

    const result: Record<string, PublicProductDealDto> = {};
    for (const id of ids) {
      const offer = offers.get(id) ?? { productPrice: 0, allVouchers: [] };
      // Used-up vouchers stay in the list (flagged) so the product page can say "Used", but never
      // count towards the best or unlockable deal.
      const allVouchers = offer.allVouchers
        // A cached answer can outlive an offer that has since expired (nothing fires when time passes),
        // so every offer is checked against the clock again as the answer is read.
        .filter((voucher) => !hasExpired(voucher.expiresAt, now))
        .filter((voucher) => !hasPriorOrders || !voucher.isFirstOrderOnly)
        .map((voucher) =>
          exhausted.has(voucher.id) ? { ...voucher, usedByYou: true } : voucher,
        )
        .sort((a, b) => Number(!!a.usedByYou) - Number(!!b.usedByYou));
      const usedUp = (voucher: ProductVoucherSummaryDto) => !!voucher.usedByYou;
      result[id] = {
        productId: id,
        bestDiscount: pickBestDeal(allVouchers, offer.productPrice, usedUp),
        unlockableDiscount: pickUnlockableDeal(allVouchers, usedUp),
        ...(options.includeVouchers ? { allVouchers } : {}),
      };
    }
    return result;
  }

  /** Every valid offer on each product, from the cache where possible and from one query otherwise. */
  private async loadProductOffers(
    ids: string[],
  ): Promise<Map<string, CachedProductOffers>> {
    const offers = new Map<string, CachedProductOffers>();
    const missing: string[] = [];

    if (this.cacheService) {
      await Promise.all(
        ids.map(async (id) => {
          const cached = await this.cacheService?.get<CachedProductOffers>(
            `discounts:deal:v6:${id}`,
          );
          if (cached !== undefined && cached !== null) offers.set(id, cached);
          else missing.push(id);
        }),
      );
    } else {
      missing.push(...ids);
    }
    if (missing.length === 0) return offers;

    const products = await this.prisma.product.findMany({
      where: { id: { in: missing }, isActive: true, isDeleted: false },
      select: {
        id: true,
        vendorId: true,
        categoryId: true,
        category: { select: { parentId: true } },
        price: true,
      },
    });
    if (products.length === 0) return offers;

    const categoryIdsOf = (p: (typeof products)[number]) => [
      p.categoryId,
      ...(p.category?.parentId ? [p.category.parentId] : []),
    ];
    const now = new Date();
    const codes = await this.prisma.discountCode.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        ],
        OR: [
          { platformwide: true },
          { vendorId: { in: [...new Set(products.map((p) => p.vendorId))] } },
          { applicableProductIds: { hasSome: products.map((p) => p.id) } },
          {
            applicableCategoryIds: {
              hasSome: [...new Set(products.flatMap(categoryIdsOf))],
            },
          },
        ],
      },
      orderBy: [{ value: 'desc' }],
    });
    // The database filter is only a coarse pre-filter; the shared eligibility rules decide what is
    // shown, exactly as checkout will. First-order offers stay in: they are hidden per viewer.
    const valid = codes.filter(
      (c) => c.usageLimit === null || c.usageCount < c.usageLimit,
    );

    for (const product of products) {
      const price = Number(product.price);
      const applicable = valid.filter((c) =>
        isProductEligible(c, {
          id: product.id,
          vendorId: product.vendorId,
          categoryIds: categoryIdsOf(product),
        }),
      );
      const { allVouchers } = buildProductDeals(
        applicable,
        price,
        isFirstOrderOnlyDiscount,
      );
      const entry: CachedProductOffers = { productPrice: price, allVouchers };
      offers.set(product.id, entry);
      if (this.cacheService) {
        void this.cacheService.set(
          `discounts:deal:v6:${product.id}`,
          entry,
          cacheSecondsUntilFirstExpiry(allVouchers, Date.now()),
        );
      }
    }
    return offers;
  }
}

/** How long an offer list may be cached: the usual 3 minutes, but never past the first offer to expire. */
export const PRODUCT_OFFERS_CACHE_SECONDS = 180;

export function hasExpired(
  expiresAt: Date | string | null | undefined,
  nowMs: number,
): boolean {
  if (!expiresAt) return false;
  return new Date(expiresAt).getTime() <= nowMs;
}

export function cacheSecondsUntilFirstExpiry(
  vouchers: Array<{ expiresAt?: Date | string | null }>,
  nowMs: number,
): number {
  let seconds = PRODUCT_OFFERS_CACHE_SECONDS;
  for (const voucher of vouchers) {
    if (!voucher.expiresAt) continue;
    const left = Math.floor(
      (new Date(voucher.expiresAt).getTime() - nowMs) / 1000,
    );
    seconds = Math.min(seconds, left);
  }
  return Math.max(1, seconds);
}

/** What is cached for a product: its price and every valid offer on it, for any viewer. */
interface CachedProductOffers {
  productPrice: number;
  allVouchers: ProductVoucherSummaryDto[];
}
