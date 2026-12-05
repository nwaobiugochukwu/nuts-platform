/** Products related by co-purchase and category. */
import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { ProductCatalogService } from '@api/modules/products/services/product-catalog.service';
import { CacheService } from '@api/infrastructure/cache/cache.service';
import {
  AFFINITY_SCORE_WEIGHT,
  ProductAffinityService,
} from './product-affinity.service';

import {
  AVAILABLE_PRODUCT,
  scoreAndDiversify,
} from '../utils/recommendation.util';

@Injectable()
export class RelatedProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductCatalogService,
    private readonly affinity: ProductAffinityService,
    @Optional() private readonly cacheService?: CacheService,
  ) {}

  async related(productId: string) {
    const fetcher = async () => {
      const product = await this.prisma.product.findFirst({
        where: {
          id: productId,
          isActive: true,
          isDeleted: false,
          category: { is: { isActive: true } },
        },
        select: {
          id: true,
          categoryId: true,
          vendorId: true,
          category: { select: { parentId: true } },
        },
      });
      if (!product) return [];

      const siblingCategories = product.category.parentId
        ? await this.prisma.category.findMany({
            where: { parentId: product.category.parentId, isActive: true },
            select: { id: true },
          })
        : [];
      const categoryIds = [
        ...new Set([
          product.categoryId,
          ...siblingCategories.map(({ id }) => id),
        ]),
      ];

      // Products bought together with this one: a read of the precomputed table (rebuilt hourly), not a
      // scan of every order that contains it.
      const coPurchased = await this.affinity.relatedTo(productId);
      const contentCandidates = await this.prisma.product.findMany({
        where: {
          id: { not: productId },
          isActive: true,
          isDeleted: false,
          category: { is: { isActive: true } },
          vendor: { isActive: true, isApproved: true },
          AND: [
            AVAILABLE_PRODUCT,
            {
              OR: [
                { categoryId: { in: categoryIds } },
                { vendorId: product.vendorId },
              ],
            },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 100,
        select: {
          id: true,
          name: true,
          description: true,
          categoryId: true,
          vendorId: true,
          createdAt: true,
          category: { select: { name: true } },
        },
      });

      const coPurchaseScores = new Map(
        coPurchased.map((item) => [
          item.productId,
          item.score * AFFINITY_SCORE_WEIGHT,
        ]),
      );
      const contentProducts = new Map(
        contentCandidates.map((candidate) => [candidate.id, candidate]),
      );
      const coPurchaseOnlyIds = coPurchased
        .map(({ productId: id }) => id)
        .filter((id) => !contentProducts.has(id));
      const coPurchaseOnly = coPurchaseOnlyIds.length
        ? await this.prisma.product.findMany({
            where: {
              id: { in: coPurchaseOnlyIds },
              isActive: true,
              isDeleted: false,
              category: { is: { isActive: true } },
              vendor: { isActive: true, isApproved: true },
              ...AVAILABLE_PRODUCT,
            },
            select: {
              id: true,
              name: true,
              description: true,
              categoryId: true,
              vendorId: true,
              createdAt: true,
              category: { select: { name: true } },
            },
          })
        : [];

      const candidates = [...contentCandidates, ...coPurchaseOnly];
      const recommendedIds = scoreAndDiversify(
        candidates,
        new Set([productId]),
        new Map(categoryIds.map((id) => [id, 2])),
        new Map([[product.vendorId, 1]]),
        new Map(),
        coPurchaseScores,
      );
      // Keep the PDP shelf tied to the current product's co-purchase and catalog
      // relationships. Generic trending items are not a valid related fallback.
      return this.products.findPublicCardsByIds(recommendedIds, true);
    };

    return this.cacheService
      ? this.cacheService.wrap(
          `recommendations:related:${productId}`,
          180,
          fetcher,
        )
      : fetcher();
  }
}
