import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type Redis from 'ioredis';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { REDIS_CLIENT } from '@api/infrastructure/cache/redis.constants';
import {
  STOCK_LEDGER_CHECK_KEY,
  type StockLedgerCheckSummary,
} from '@api/infrastructure/observability/metrics/stock-ledger-check.constants';

export interface StockLedgerMismatch {
  kind:
    | 'product'
    | 'variant'
    | 'variant-product'
    | 'house-product'
    | 'house-variant';
  id: string;
  /** What the product or variant says it holds (for a `house-` kind: the part at NUTS House). */
  stock: number;
  /** What its ledger lines add up to (a product with variants must hold zero; a `house-` kind sums only NUTS House lines). */
  ledger: number;
}

export interface StockLedgerCheckResult {
  checked: number;
  mismatches: StockLedgerMismatch[];
}

/** How many examples are written to the log (the count is always complete). */
const EXAMPLES_LOGGED = 20;

/**
 * The nightly proof that the stock numbers can be explained. For every product without variants and every
 * variant, the stock must equal the sum of its ledger lines, and the part at NUTS House must equal the sum of
 * its NUTS House lines (so each pool is proved separately); a product with variants must hold none itself.
 * Any difference is a bug or a hand edit: it is logged with the ids and raised as a metric that alerts.
 * The check only reads.
 */
@Injectable()
export class StockLedgerCheckService {
  private readonly logger = new Logger(StockLedgerCheckService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {}

  async verify(): Promise<StockLedgerCheckResult> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        kind: StockLedgerMismatch['kind'];
        id: string;
        stock: number;
        ledger: number;
      }>
    >(Prisma.sql`
      SELECT 'product' AS kind, p."id", p."stock", COALESCE(l.total, 0)::int AS ledger
      FROM "products" p
      LEFT JOIN (
        SELECT "productId", SUM("adjustment") AS total
        FROM "stock_history" WHERE "variantId" IS NULL GROUP BY "productId"
      ) l ON l."productId" = p."id"
      WHERE NOT p."hasVariants" AND p."stock" <> COALESCE(l.total, 0)
      UNION ALL
      SELECT 'variant', v."id", v."stock", COALESCE(l.total, 0)::int
      FROM "product_variants" v
      LEFT JOIN (
        SELECT "variantId", SUM("adjustment") AS total
        FROM "stock_history" WHERE "variantId" IS NOT NULL GROUP BY "variantId"
      ) l ON l."variantId" = v."id"
      WHERE v."stock" <> COALESCE(l.total, 0)
      UNION ALL
      SELECT 'variant-product', p."id", p."stock", 0
      FROM "products" p
      WHERE p."hasVariants" AND p."stock" <> 0
      UNION ALL
      SELECT 'house-product', p."id", p."houseStock", COALESCE(l.total, 0)::int
      FROM "products" p
      LEFT JOIN (
        SELECT "productId", SUM("adjustment") AS total
        FROM "stock_history" WHERE "variantId" IS NULL AND "pool" = 'NUTS_HOUSE' GROUP BY "productId"
      ) l ON l."productId" = p."id"
      WHERE p."houseStock" <> COALESCE(l.total, 0)
      UNION ALL
      SELECT 'house-variant', v."id", v."houseStock", COALESCE(l.total, 0)::int
      FROM "product_variants" v
      LEFT JOIN (
        SELECT "variantId", SUM("adjustment") AS total
        FROM "stock_history" WHERE "variantId" IS NOT NULL AND "pool" = 'NUTS_HOUSE' GROUP BY "variantId"
      ) l ON l."variantId" = v."id"
      WHERE v."houseStock" <> COALESCE(l.total, 0)
    `);

    const checked = await this.prisma.product.count();
    const mismatches = rows.map((row) => ({
      kind: row.kind,
      id: row.id,
      stock: Number(row.stock),
      ledger: Number(row.ledger),
    }));

    await this.remember({
      mismatches: mismatches.length,
      checkedAt: Math.floor(Date.now() / 1000),
    });
    if (mismatches.length === 0) {
      this.logger.log(
        `Stock ledger check passed (${checked} products checked)`,
      );
    } else {
      this.logger.error(
        {
          event: 'stock.ledger_mismatch',
          count: mismatches.length,
          examples: mismatches.slice(0, EXAMPLES_LOGGED),
        },
        `Stock ledger check found ${mismatches.length} quantity(ies) that do not match their ledger lines`,
      );
    }
    return { checked, mismatches };
  }

  /** Leaves the result where the scraped programs can report it (a week, far longer than the nightly gap). */
  private async remember(summary: StockLedgerCheckSummary): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.set(
        STOCK_LEDGER_CHECK_KEY,
        JSON.stringify(summary),
        'EX',
        7 * 24 * 60 * 60,
      );
    } catch (error) {
      this.logger.warn(
        `Could not store the stock ledger check result: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
