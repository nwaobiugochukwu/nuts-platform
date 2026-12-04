import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import type {
  ProductPriceChangedPayload,
  ProductRestockedPayload,
} from '@api/infrastructure/messaging/events/event-payloads.types';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  NotificationPriority,
  NotificationType,
  Prisma,
  ROLE,
} from '@prisma/client';
import {
  WISHLIST_CHUNK_SIZE,
  WISHLIST_CONCURRENCY,
  WISHLIST_TIME_BUDGET_MS,
} from '../constants/wishlist-alerts.constants';
import { NotificationsService } from '../services/notifications.service';

const HANDLED_TYPES = [
  DomainEvents.PRODUCT_PRICE_CHANGED,
  DomainEvents.PRODUCT_RESTOCKED,
] as const;

type WishlistAlertsPayload = ProductPriceChangedPayload &
  ProductRestockedPayload;

interface WishlistRow {
  id: string;
  userId: string;
  variantId: string | null;
  lastObservedAt: Date;
  lastObservedStock: number | null;
}

/**
 * Tells the people who saved a product that its price dropped (`product.price_changed`) or that it
 * is back in stock (`product.restocked`).
 *
 * A popular product can have thousands of wishlisters, far more than fit in the queue handler
 * timeout when handled one row at a time, so a run is chunked and time-boxed. Wishlist rows are
 * read in ascending id order, `WISHLIST_CHUNK_SIZE` at a time; the notifications of a chunk are
 * created with bounded concurrency and the chunk's snapshots (what the shopper last saw) are
 * moved forward with one `updateMany`. When the budget (`WISHLIST_TIME_BUDGET_MS`) is spent and
 * rows may remain, the run publishes the same event again with a `continuation` cursor, in one
 * transaction, and succeeds: a continuation never counts as a failed attempt.
 *
 * Idempotency has three layers. The event id (`processed.runOnce`) skips a redelivered message.
 * Every notification has the existing per-wishlist-row dedupe key (`wishlist:<row>:<kind>:<snapshot>`),
 * so a repeated chunk inserts nothing. And rows whose snapshot already shows the new price (or an
 * in-stock figure) are not selected again, so a retry after a partial run, whose snapshots already
 * moved on, does not notify twice under a fresh key.
 *
 * A failure to create one person's notification is logged and skipped (their snapshot stays, so a
 * later event can still reach them); a database or broker failure of the run itself is rethrown so
 * the queue retries it.
 */
@Injectable()
export class WishlistAlertsConsumer implements OnModuleInit {
  private readonly logger = new Logger(WishlistAlertsConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly transactions: TransactionRunnerService,
    private readonly processed: ProcessedEventService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.WISHLIST_ALERTS,
      async (raw) => {
        const event = parseEnvelope<WishlistAlertsPayload>(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        const payload = event.payload;
        if (!payload?.productId) {
          throw new PermanentConsumerError(`${event.type} has no productId`);
        }
        await this.processed.runOnce('wishlist-alerts', event.eventId, () =>
          event.type === DomainEvents.PRODUCT_PRICE_CHANGED
            ? this.handlePriceChanged(payload)
            : this.handleRestocked(payload),
        );
      },
    );
  }

  /** Overridable clock (tests). */
  protected now(): number {
    return Date.now();
  }

  private async handlePriceChanged(
    payload: ProductPriceChangedPayload,
  ): Promise<void> {
    const { productId, oldPrice, newPrice } = payload;
    const startedAt = this.now();
    const currentPrice = new Prisma.Decimal(newPrice);
    const previousPrice = new Prisma.Decimal(oldPrice);

    if (!currentPrice.lessThan(previousPrice)) return;

    const product = await this.prisma.product.findFirst({
      where: { id: productId, isActive: true, isDeleted: false },
      select: { id: true, name: true, slug: true },
    });
    if (!product) return;

    let cursor = payload.continuation?.resumeAfter;
    let chunks = 0;
    for (;;) {
      if (chunks > 0 && this.now() - startedAt >= WISHLIST_TIME_BUDGET_MS) {
        await this.scheduleContinuation(
          DomainEvents.PRODUCT_PRICE_CHANGED,
          { productId, oldPrice, newPrice },
          cursor,
          (payload.continuation?.sequence ?? 0) + 1,
        );
        return;
      }

      const items = await this.prisma.wishlistItem.findMany({
        where: {
          productId,
          product: { isActive: true, isDeleted: false },
          ...(cursor ? { id: { gt: cursor } } : {}),
          // Rows that already saw this price were handled by an earlier run of this event.
          OR: [
            { lastObservedPrice: null },
            { lastObservedPrice: { not: currentPrice } },
          ],
        },
        orderBy: { id: 'asc' },
        take: WISHLIST_CHUNK_SIZE,
        select: {
          id: true,
          userId: true,
          variantId: true,
          lastObservedAt: true,
          lastObservedStock: true,
        },
      });
      if (items.length === 0) return;

      const notified = await this.notifyChunk(items, (item) => ({
        userId: item.userId,
        role: ROLE.USER,
        type: NotificationType.PRICE_DROP,
        title: 'A saved item is now cheaper',
        message: `${product.name} dropped to ₦${currentPrice.toFixed(2)}.`,
        priority: NotificationPriority.MEDIUM,
        link: `/product/${product.slug}`,
        dedupeKey: `wishlist:${item.id}:price-drop:${item.lastObservedAt.toISOString()}`,
        metadata: {
          productId,
          previousPrice: previousPrice.toString(),
          currentPrice: currentPrice.toString(),
        },
      }));
      await this.moveSnapshots(items, notified, {
        lastObservedPrice: currentPrice,
      });

      chunks += 1;
      cursor = items[items.length - 1].id;
      if (items.length < WISHLIST_CHUNK_SIZE) return;
    }
  }

  private async handleRestocked(
    payload: ProductRestockedPayload,
  ): Promise<void> {
    const { productId, variantId } = payload;
    const startedAt = this.now();

    const product = await this.prisma.product.findFirst({
      where: { id: productId, isActive: true, isDeleted: false },
      select: {
        id: true,
        name: true,
        slug: true,
        stock: true,
        hasVariants: true,
      },
    });
    if (!product) return;

    const stock = await this.currentStock(product, variantId);
    // A stale event (sold out again since) must not say "available again".
    if (stock.product <= 0 && (stock.variant ?? 0) <= 0) return;

    let cursor = payload.continuation?.resumeAfter;
    let chunks = 0;
    for (;;) {
      if (chunks > 0 && this.now() - startedAt >= WISHLIST_TIME_BUDGET_MS) {
        await this.scheduleContinuation(
          DomainEvents.PRODUCT_RESTOCKED,
          { productId, ...(variantId ? { variantId } : {}) },
          cursor,
          (payload.continuation?.sequence ?? 0) + 1,
        );
        return;
      }

      const items = await this.prisma.wishlistItem.findMany({
        where: {
          productId,
          // The ones that saw it out of stock; a handled row is moved to an in-stock figure below.
          lastObservedStock: { lte: 0 },
          product: { isActive: true, isDeleted: false },
          // A restocked variant concerns shoppers who saved it or saved the product as a whole.
          ...(variantId ? { OR: [{ variantId }, { variantId: null }] } : {}),
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: 'asc' },
        take: WISHLIST_CHUNK_SIZE,
        select: {
          id: true,
          userId: true,
          variantId: true,
          lastObservedAt: true,
          lastObservedStock: true,
        },
      });
      if (items.length === 0) return;

      const stockOf = (item: WishlistRow) =>
        item.variantId && item.variantId === variantId && stock.variant !== null
          ? stock.variant
          : stock.product;
      const eligible = items.filter((item) => stockOf(item) > 0);

      const notified = await this.notifyChunk(eligible, (item) => ({
        userId: item.userId,
        role: ROLE.USER,
        type: NotificationType.RESTOCKED,
        title: 'A saved item is back in stock',
        message: `${product.name} is available again.`,
        priority: NotificationPriority.MEDIUM,
        link: `/product/${product.slug}`,
        dedupeKey: `wishlist:${item.id}:restocked:${item.lastObservedAt.toISOString()}`,
        metadata: {
          productId,
          previousStock: item.lastObservedStock,
        },
      }));
      // Rows have different in-stock figures (a variant or the whole product): group them.
      const byStock = new Map<number, WishlistRow[]>();
      for (const item of eligible) {
        const value = stockOf(item);
        byStock.set(value, [...(byStock.get(value) ?? []), item]);
      }
      for (const [value, rows] of byStock) {
        await this.moveSnapshots(rows, notified, { lastObservedStock: value });
      }

      chunks += 1;
      cursor = items[items.length - 1].id;
      if (items.length < WISHLIST_CHUNK_SIZE) return;
    }
  }

  /** What is in stock now: the product as a whole, and the variant that was restocked (if any). */
  private async currentStock(
    product: { id: string; stock: number; hasVariants: boolean },
    variantId?: string,
  ): Promise<{ product: number; variant: number | null }> {
    let productStock = Math.max(0, product.stock);
    if (product.hasVariants) {
      const sum = await this.prisma.productVariant.aggregate({
        where: { productId: product.id, isActive: true, isDeleted: false },
        _sum: { stock: true },
      });
      productStock = Math.max(0, sum._sum.stock ?? 0);
    }
    let variantStock: number | null = null;
    if (variantId) {
      const variant = await this.prisma.productVariant.findFirst({
        where: { id: variantId, isActive: true, isDeleted: false },
        select: { stock: true },
      });
      variantStock = Math.max(0, variant?.stock ?? 0);
    }
    return { product: productStock, variant: variantStock };
  }

  /**
   * Creates the notifications of a chunk with bounded concurrency (each is a preference check and
   * an insert, so one big `Promise.all` would exhaust the connection pool). Returns the ids of the
   * rows whose notification now exists (created, or already there under the same dedupe key).
   */
  private async notifyChunk(
    items: WishlistRow[],
    toNotification: (
      item: WishlistRow,
    ) => Parameters<NotificationsService['create']>[0],
  ): Promise<Set<string>> {
    const done = new Set<string>();
    let failures = 0;
    for (let i = 0; i < items.length; i += WISHLIST_CONCURRENCY) {
      const slice = items.slice(i, i + WISHLIST_CONCURRENCY);
      await Promise.all(
        slice.map(async (item) => {
          try {
            await this.notifications.create(toNotification(item));
            done.add(item.id);
          } catch (err: unknown) {
            failures += 1;
            this.logger.warn(
              `Failed wishlist notification for user ${item.userId}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }),
      );
    }
    if (failures > 0) {
      this.logger.warn(
        `${failures} of ${items.length} wishlist notifications failed in this chunk.`,
      );
    }
    return done;
  }

  /**
   * Moves what the shopper last saw forward for the rows that were handled, in one statement. The
   * guard `lastObservedAt <= the newest value read` leaves alone a row the shopper refreshed in
   * the meantime (a refresh stamps a later time).
   */
  private async moveSnapshots(
    rows: WishlistRow[],
    notified: Set<string>,
    data: Prisma.WishlistItemUpdateManyMutationInput,
  ): Promise<void> {
    const handled = rows.filter((row) => notified.has(row.id));
    if (handled.length === 0) return;
    const newestRead = new Date(
      Math.max(...handled.map((row) => row.lastObservedAt.getTime())),
    );
    await this.prisma.wishlistItem
      .updateMany({
        where: {
          id: { in: handled.map((row) => row.id) },
          lastObservedAt: { lte: newestRead },
        },
        data: { ...data, lastObservedAt: new Date(this.now()) },
      })
      .catch((err: unknown) =>
        this.logger.warn(
          `Failed moving wishlist snapshots: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
  }

  /** Publishes the same fact again with a cursor, in one transaction, so the rest is done by the next run. */
  private async scheduleContinuation(
    type:
      | typeof DomainEvents.PRODUCT_PRICE_CHANGED
      | typeof DomainEvents.PRODUCT_RESTOCKED,
    base: {
      productId: string;
      oldPrice?: string;
      newPrice?: string;
      variantId?: string;
    },
    resumeAfter: string | undefined,
    sequence: number,
  ): Promise<void> {
    const continuation = { resumeAfter, sequence };
    await this.transactions.run(
      async (ctx) => {
        if (type === DomainEvents.PRODUCT_PRICE_CHANGED) {
          await ctx.publish({
            type,
            aggregate: { type: 'product', id: base.productId },
            actor: { type: 'system' },
            payload: {
              productId: base.productId,
              oldPrice: base.oldPrice as string,
              newPrice: base.newPrice as string,
              continuation,
            },
          });
        } else {
          await ctx.publish({
            type,
            aggregate: { type: 'product', id: base.productId },
            actor: { type: 'system' },
            payload: {
              productId: base.productId,
              ...(base.variantId ? { variantId: base.variantId } : {}),
              continuation,
            },
          });
        }
      },
      { name: 'wishlist-alerts.continue', preset: 'short' },
    );
    this.logger.log(
      `Wishlist alerts for product ${base.productId}: time budget reached; continuation #${sequence} scheduled.`,
    );
  }
}
