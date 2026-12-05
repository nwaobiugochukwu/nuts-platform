import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@api/infrastructure/database/prisma.service';

/** Orders older than this are ignored. */
export const AFFINITY_WINDOW_DAYS = 365;
/** A purchase counts half as much for every 90 days since it was made. */
export const AFFINITY_HALF_LIFE_DAYS = 90;
/** Orders with more distinct products than this (a bulk buy) say little about which go together. */
export const AFFINITY_MAX_ORDER_SIZE = 20;
/** The strongest partners kept for each product. */
export const AFFINITY_TOP_PER_PRODUCT = 50;
/**
 * Added to the divisor of the score so a pair seen once between two rarely-bought products does not
 * outrank a pair proven across many orders (a score of 1 would otherwise be too easy to reach).
 */
export const AFFINITY_SHRINKAGE = 2;
/**
 * How many orders a pair needs before it counts for most of its score: the score is multiplied by
 * pairs / (pairs + this), so a pair seen once keeps a third and a pair seen ten times keeps most.
 */
export const AFFINITY_CONFIDENCE = 2;
/** The score is 0 to 1; the recommendation scoring works on a scale of about 25 for a strong signal. */
export const AFFINITY_SCORE_WEIGHT = 25;

export interface AffinityPartner {
  productId: string;
  /** 0 to 1: how strongly it is bought together with the product asked about. */
  score: number;
  /** Orders in which the two were bought together. */
  pairCount: number;
}

/**
 * "Bought together", as a table that is rebuilt on a schedule instead of being worked out from every
 * order on each request.
 *
 * The score is cosine-like and fades with age: for two products A and B, the weight of the orders
 * containing both, divided by the square root of the weight of A's orders times B's, with a small
 * shrinkage so thin evidence scores low. A plain cosine is small for popular products, so each
 * product's partners are then scaled against its own best partner (the best scores 1) and by how
 * many orders back the pair, so the strongest, best-evidenced partners stand out whatever the
 * product's popularity. Only delivered orders count (a cancelled or refunded one
 * says nothing about what people keep). Nothing that serves a request writes the table.
 */
@Injectable()
export class ProductAffinityService {
  private readonly logger = new Logger(ProductAffinityService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Rebuilds the table in one pass: upsert every pair, then delete what this pass did not touch, so
   * readers are never blocked and never see a half-built table. Safe to run twice at once or to repeat.
   */
  async rebuild(): Promise<{ pairs: number; removed: number }> {
    const startedAt = new Date();
    const halfLifeSeconds = AFFINITY_HALF_LIFE_DAYS * 86_400;
    const pairs = await this.prisma.$executeRaw(Prisma.sql`
      WITH delivered AS (
        SELECT oi."orderId", oi."productId", MAX(o."createdAt") AS ordered_at
        FROM order_items oi
        JOIN orders o ON o.id = oi."orderId"
        WHERE o.status = 'DELIVERED'
          AND o."createdAt" > ${startedAt}::timestamp - make_interval(days => ${AFFINITY_WINDOW_DAYS})
        GROUP BY oi."orderId", oi."productId"
      ),
      sized AS (
        SELECT "orderId" FROM delivered GROUP BY "orderId" HAVING COUNT(*) BETWEEN 2 AND ${AFFINITY_MAX_ORDER_SIZE}
      ),
      weighted AS (
        SELECT *, POWER(0.5, EXTRACT(EPOCH FROM (${startedAt}::timestamp - ordered_at)) / ${halfLifeSeconds}) AS weight
        FROM delivered
      ),
      pairs AS (
        SELECT a."productId" AS product_id, b."productId" AS other_product_id,
               SUM(a.weight) AS together, COUNT(*) AS pair_count
        FROM weighted a
        JOIN weighted b ON b."orderId" = a."orderId" AND b."productId" <> a."productId"
        JOIN sized s ON s."orderId" = a."orderId"
        GROUP BY 1, 2
      ),
      totals AS (
        SELECT "productId" AS product_id, SUM(weight) AS total FROM weighted GROUP BY 1
      ),
      scored AS (
        SELECT p.product_id, p.other_product_id, p.pair_count,
               p.together / (SQRT(ta.total * tb.total) + ${AFFINITY_SHRINKAGE}) AS score
        FROM pairs p
        JOIN totals ta ON ta.product_id = p.product_id
        JOIN totals tb ON tb.product_id = p.other_product_id
      ),
      ranked AS (
        SELECT *,
               ROW_NUMBER() OVER (
                 PARTITION BY product_id ORDER BY score DESC, pair_count DESC, other_product_id
               ) AS position,
               score / MAX(score) OVER (PARTITION BY product_id) AS relative_score
        FROM scored
      )
      INSERT INTO product_affinity (product_id, other_product_id, score, pair_count, updated_at)
      SELECT r.product_id, r.other_product_id,
             LEAST(1, r.relative_score * r.pair_count::float / (r.pair_count + ${AFFINITY_CONFIDENCE})),
             r.pair_count::int, ${startedAt}::timestamp
      FROM ranked r
      JOIN products pa ON pa.id = r.product_id
      JOIN products pb ON pb.id = r.other_product_id
      WHERE r.position <= ${AFFINITY_TOP_PER_PRODUCT}
      ON CONFLICT (product_id, other_product_id)
      DO UPDATE SET score = EXCLUDED.score, pair_count = EXCLUDED.pair_count, updated_at = EXCLUDED.updated_at
    `);
    const removed = await this.prisma.$executeRaw(
      Prisma.sql`DELETE FROM product_affinity WHERE updated_at < ${startedAt}::timestamp`,
    );
    this.logger.log(
      `Rebuilt product affinity: ${pairs} pair(s) written, ${removed} stale pair(s) removed in ${Date.now() - startedAt.getTime()} ms`,
    );
    return { pairs: Number(pairs), removed: Number(removed) };
  }

  /** The products most often bought together with this one, strongest first. */
  async relatedTo(productId: string, limit = 150): Promise<AffinityPartner[]> {
    const rows = await this.prisma.productAffinity.findMany({
      where: { productId },
      orderBy: [{ score: 'desc' }, { otherProductId: 'asc' }],
      take: limit,
      select: { otherProductId: true, score: true, pairCount: true },
    });
    return rows.map((row) => ({
      productId: row.otherProductId,
      score: row.score,
      pairCount: row.pairCount,
    }));
  }

  /**
   * Products bought together with any of these (a customer's recent purchases), minus the ones to
   * leave out. A product that goes with several of them scores a little higher than one that goes
   * with a single one.
   */
  async forSeeds(
    seedIds: string[],
    excludeIds: string[],
    limit = 150,
  ): Promise<AffinityPartner[]> {
    if (seedIds.length === 0) return [];
    const rows = await this.prisma.productAffinity.groupBy({
      by: ['otherProductId'],
      where: {
        productId: { in: seedIds },
        ...(excludeIds.length > 0
          ? { otherProductId: { notIn: excludeIds } }
          : {}),
      },
      _max: { score: true },
      _sum: { pairCount: true },
      _count: { _all: true },
      orderBy: { _max: { score: 'desc' } },
      take: limit,
    });
    return rows.map((row) => ({
      productId: row.otherProductId,
      score: Math.min(1, (row._max.score ?? 0) + 0.1 * (row._count._all - 1)),
      pairCount: row._sum.pairCount ?? 0,
    }));
  }
}
