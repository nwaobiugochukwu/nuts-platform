import { Injectable, Logger } from '@nestjs/common';
import { OnModuleInit } from '@nestjs/common';
import {
  NotificationPriority,
  NotificationType,
  Prisma,
  ROLE,
} from '@prisma/client';
import { roleCan } from '@api/config/process-role.config';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { NotificationsService } from '../services/notifications.service';

interface PriceChangedPayload {
  productId: string;
  oldPrice: string;
  newPrice: string;
}

interface RestockedPayload {
  productId: string;
  variantId?: string;
}

type WishlistAlertsPayload = PriceChangedPayload | RestockedPayload;

@Injectable()
export class WishlistAlertsConsumer implements OnModuleInit {
  private readonly logger = new Logger(WishlistAlertsConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async onModuleInit() {
    if (!roleCan('consumers')) return;
    await this.rabbitmq.consume<WishlistAlertsPayload>(
      RABBITMQ_QUEUES.WISHLIST_ALERTS,
      async (payload, message) => {
        if (!payload?.productId) return;
        const routingKey = message?.fields?.routingKey as string | undefined;
        if (
          routingKey === DomainEvents.PRODUCT_PRICE_CHANGED &&
          'oldPrice' in payload
        ) {
          await this.handlePriceChanged(payload);
        } else if (routingKey === DomainEvents.PRODUCT_RESTOCKED) {
          await this.handleRestocked(payload);
        }
      },
    );
  }

  private async handlePriceChanged(
    payload: PriceChangedPayload,
  ): Promise<void> {
    const { productId, oldPrice, newPrice } = payload;
    const currentPrice = new Prisma.Decimal(newPrice);
    const previousPrice = new Prisma.Decimal(oldPrice);

    if (!currentPrice.lessThan(previousPrice)) return;

    const product = await this.prisma.product.findFirst({
      where: { id: productId, isActive: true, isDeleted: false },
      select: { id: true, name: true, slug: true },
    });
    if (!product) return;

    const wishlistItems = await this.prisma.wishlistItem.findMany({
      where: { productId, product: { isActive: true, isDeleted: false } },
      select: { id: true, userId: true, lastObservedAt: true },
    });

    for (const item of wishlistItems) {
      const snapshotKey = item.lastObservedAt.toISOString();
      await this.notifications
        .create({
          userId: item.userId,
          role: ROLE.USER,
          type: NotificationType.PRICE_DROP,
          title: 'A saved item is now cheaper',
          message: `${product.name} dropped to ₦${currentPrice.toFixed(2)}.`,
          priority: NotificationPriority.MEDIUM,
          link: `/product/${product.slug}`,
          dedupeKey: `wishlist:${item.id}:price-drop:${snapshotKey}`,
          metadata: {
            productId,
            previousPrice: previousPrice.toString(),
            currentPrice: currentPrice.toString(),
          },
        })
        .catch((err: unknown) =>
          this.logger.warn(
            `Failed price-drop notification for user ${item.userId}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );

      await this.prisma.wishlistItem
        .updateMany({
          where: {
            id: item.id,
            lastObservedAt: item.lastObservedAt,
          },
          data: {
            lastObservedPrice: currentPrice,
            lastObservedAt: new Date(),
          },
        })
        .catch(() => null);
    }
  }

  private async handleRestocked(payload: RestockedPayload): Promise<void> {
    const { productId } = payload;

    const product = await this.prisma.product.findFirst({
      where: { id: productId, isActive: true, isDeleted: false },
      select: { id: true, name: true, slug: true },
    });
    if (!product) return;

    const wishlistItems = await this.prisma.wishlistItem.findMany({
      where: {
        productId,
        lastObservedStock: { lte: 0 },
        product: { isActive: true, isDeleted: false },
      },
      select: {
        id: true,
        userId: true,
        lastObservedAt: true,
        lastObservedStock: true,
      },
    });

    for (const item of wishlistItems) {
      const snapshotKey = item.lastObservedAt.toISOString();
      await this.notifications
        .create({
          userId: item.userId,
          role: ROLE.USER,
          type: NotificationType.RESTOCKED,
          title: 'A saved item is back in stock',
          message: `${product.name} is available again.`,
          priority: NotificationPriority.MEDIUM,
          link: `/product/${product.slug}`,
          dedupeKey: `wishlist:${item.id}:restocked:${snapshotKey}`,
          metadata: {
            productId,
            previousStock: item.lastObservedStock,
          },
        })
        .catch((err: unknown) =>
          this.logger.warn(
            `Failed restocked notification for user ${item.userId}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );

      await this.prisma.wishlistItem
        .updateMany({
          where: { id: item.id, lastObservedAt: item.lastObservedAt },
          data: { lastObservedAt: new Date() },
        })
        .catch(() => null);
    }
  }
}
