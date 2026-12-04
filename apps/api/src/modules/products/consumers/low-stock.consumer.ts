import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OnModuleInit } from '@nestjs/common';
import { ROLE, NotificationPriority, NotificationType } from '@prisma/client';
import type Redis from 'ioredis';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import { PermanentConsumerError } from '@api/infrastructure/messaging/rabbitmq/consumer-retry.util';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import {
  RABBITMQ_QUEUES,
  RABBITMQ_ROUTING_KEYS,
} from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { EmailTemplatesService } from '@api/infrastructure/mail/email-templates.service';
import { REDIS_CLIENT } from '@api/infrastructure/cache/redis.constants';
import { LOW_STOCK } from '@api/common/constants';
import { NotificationsService } from '@api/modules/notifications/services/notifications.service';
import { NotificationPreferencesService } from '@api/modules/notifications/services/notification-preferences.service';
import { isLowStock } from '../utils/low-stock.util';

const HANDLED_TYPES = [
  DomainEvents.PRODUCT_LOW_STOCK_DETECTED,
  DomainEvents.STOCK_RESERVED,
] as const;

interface LowStockDetectedPayload {
  productId: string;
  currentStock: number;
  variantId?: string;
}

interface StockReservedPayload {
  productId: string;
  variantId?: string;
  quantity: number;
  orderId: string;
}

/**
 * Tells a vendor that a product (or variant) is running low: an in-app notice and an email, at most
 * once per `LOW_STOCK.DUPLICATE_WINDOW_HOURS` per product or variant.
 *
 * It reacts to two facts. `product.low_stock_detected` is published with the stock change itself
 * (manual adjustment, inventory command, product update) by the single low-stock rule
 * (`utils/low-stock.util.ts`). `stock.reserved` is checkout taking stock: it is the reason the
 * daily low-stock scan used to exist, so a sale that leaves a product low (or sold out) is judged
 * here by the same rule, and the finding is published as `product.low_stock_detected` or
 * `product.out_of_stock` in one transaction, which this consumer then picks up like any other.
 *
 * The email is an `email.dispatch` command written to the outbox, so a broker outage cannot lose it.
 */
@Injectable()
export class LowStockConsumer implements OnModuleInit {
  private readonly logger = new Logger(LowStockConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly prisma: PrismaService,
    private readonly emailTemplates: EmailTemplatesService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly transactions: TransactionRunnerService,
    private readonly processed: ProcessedEventService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional()
    private readonly preferencesService?: NotificationPreferencesService,
  ) {}

  async onModuleInit() {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.PRODUCT_ALERTS,
      async (raw) => {
        const event = parseEnvelope<
          LowStockDetectedPayload | StockReservedPayload
        >(raw, { type: HANDLED_TYPES, supportedVersions: [1] });
        if (!event.payload?.productId) {
          throw new PermanentConsumerError(`${event.type} has no productId`);
        }
        await this.processed.runOnce('low-stock', event.eventId, () =>
          event.type === DomainEvents.STOCK_RESERVED
            ? this.handleStockReserved(event.payload as StockReservedPayload)
            : this.handleLowStockDetected(
                event.payload as LowStockDetectedPayload,
              ),
        );
      },
    );
  }

  /**
   * Checkout took stock: if what is left is low (or nothing), say so as a fact. Alerts are
   * deduplicated per product or variant below, so many sales of the same item send one alert.
   */
  private async handleStockReserved(
    payload: StockReservedPayload,
  ): Promise<void> {
    const { productId, variantId } = payload;
    const product = await this.prisma.product.findFirst({
      where: { id: productId, isActive: true, isDeleted: false },
      select: { lowStockThreshold: true },
    });
    if (!product) return;
    let stock: number;
    if (variantId) {
      const variant = await this.prisma.productVariant.findUnique({
        where: { id: variantId },
        select: { stock: true },
      });
      if (!variant) return;
      stock = variant.stock;
    } else {
      const row = await this.prisma.product.findUnique({
        where: { id: productId },
        select: { stock: true },
      });
      if (!row) return;
      stock = row.stock;
    }

    const outOfStock = stock <= 0;
    if (!outOfStock && !isLowStock(stock, product.lowStockThreshold)) return;

    await this.transactions.run(
      async (ctx) => {
        const aggregate = { type: 'product', id: productId };
        const actor = { type: 'system' as const };
        if (outOfStock) {
          await ctx.publish({
            type: DomainEvents.PRODUCT_OUT_OF_STOCK,
            aggregate,
            actor,
            payload: { productId, ...(variantId ? { variantId } : {}) },
          });
        } else {
          await ctx.publish({
            type: DomainEvents.PRODUCT_LOW_STOCK_DETECTED,
            aggregate,
            actor,
            payload: {
              productId,
              currentStock: stock,
              ...(variantId ? { variantId } : {}),
            },
          });
        }
      },
      { name: 'low-stock.detect', preset: 'short' },
    );
  }

  private async handleLowStockDetected(
    payload: LowStockDetectedPayload,
  ): Promise<void> {
    const { productId, currentStock, variantId } = payload;
    const duplicateWindowSeconds = LOW_STOCK.DUPLICATE_WINDOW_HOURS * 60 * 60;
    const dedupId = variantId
      ? `lowstock:variant:${variantId}`
      : `lowstock:product:${productId}`;

    const alreadySent = await this.redis.get(dedupId);
    if (alreadySent) return;

    const product = await this.prisma.product.findFirst({
      where: { id: productId, isActive: true, isDeleted: false },
      select: {
        id: true,
        name: true,
        vendor: {
          select: { id: true, email: true, storeName: true },
        },
      },
    });

    if (!product) return;

    const variantName = variantId
      ? await this.resolveVariantName(variantId)
      : undefined;

    const title = 'Low Stock Alert';
    const message = `${product.name}${variantName ? ` (${variantName})` : ''} is running low (${currentStock} remaining).`;

    if (this.notifications) {
      try {
        await this.notifications.create({
          userId: product.vendor.id,
          role: ROLE.VENDOR,
          type: NotificationType.LOW_STOCK_ALERT,
          title,
          message,
          priority: NotificationPriority.HIGH,
          link: '/vendor/products',
          dedupeKey: `lowstock:inapp:${dedupId}`,
          metadata: { productId, currentStock, variantName },
        });
      } catch (err) {
        this.logger.warn(
          `Failed creating in-app low stock alert for vendor ${product.vendor.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    let canSendEmail = true;
    if (this.preferencesService) {
      canSendEmail = await this.preferencesService.canSend(
        product.vendor.id,
        ROLE.VENDOR,
        'email',
        'inventoryAlerts',
      );
    }

    if (canSendEmail) {
      const html = this.emailTemplates.lowStockAlert({
        vendorStoreName: product.vendor.storeName,
        productName: product.name,
        currentStock,
        variantName,
      });

      // An email.dispatch command in the outbox: committed before it is sent, so it cannot be lost.
      await this.transactions.run(
        (ctx) =>
          ctx.emit(
            'email',
            variantId ?? productId,
            RABBITMQ_ROUTING_KEYS.EMAIL_DISPATCH,
            {
              to: product.vendor.email,
              subject: `Low Stock Alert - ${product.name}`,
              html,
              type: 'low_stock_alert',
              metadata: {
                productName: product.name,
                currentStock,
                variantName,
              },
            },
          ),
        { name: 'low-stock.email', preset: 'short' },
      );
    }

    await this.redis.set(dedupId, 'sent', 'EX', duplicateWindowSeconds);
  }

  private formatOptions(options: unknown): string | undefined {
    if (Array.isArray(options)) {
      const values = (options as unknown[])
        .filter(
          (o): o is Record<string, unknown> =>
            typeof o === 'object' && o !== null,
        )
        .map((o) => (typeof o['value'] === 'string' ? o['value'] : ''))
        .filter(Boolean);
      return values.length ? values.join(', ') : undefined;
    }
    if (typeof options === 'object' && options !== null) {
      const values = Object.values(options as Record<string, unknown>).filter(
        (v): v is string => typeof v === 'string',
      );
      return values.length ? values.join(', ') : undefined;
    }
    return undefined;
  }

  private async resolveVariantName(
    variantId: string,
  ): Promise<string | undefined> {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      select: { options: true },
    });
    if (!variant?.options) return undefined;
    return this.formatOptions(variant.options);
  }
}
