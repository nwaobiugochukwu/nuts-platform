import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OnModuleInit } from '@nestjs/common';
import { ROLE, NotificationPriority, NotificationType } from '@prisma/client';
import type Redis from 'ioredis';
import { roleCan } from '@api/config/process-role.config';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { EmailTemplatesService } from '@api/infrastructure/mail/email-templates.service';
import { REDIS_CLIENT } from '@api/infrastructure/cache/redis.constants';
import { LOW_STOCK } from '@api/common/constants';
import { NotificationsService } from '@api/modules/notifications/services/notifications.service';
import { NotificationPreferencesService } from '@api/modules/notifications/services/notification-preferences.service';

interface LowStockDetectedPayload {
  productId: string;
  currentStock: number;
  variantId?: string;
}

@Injectable()
export class LowStockConsumer implements OnModuleInit {
  private readonly logger = new Logger(LowStockConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly prisma: PrismaService,
    private readonly emailTemplates: EmailTemplatesService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional()
    private readonly preferencesService?: NotificationPreferencesService,
  ) {}

  async onModuleInit() {
    if (!roleCan('consumers')) return;
    await this.rabbitmq.consume<LowStockDetectedPayload>(
      RABBITMQ_QUEUES.PRODUCT_ALERTS,
      async (payload) => {
        if (!payload?.productId) return;
        await this.handleLowStockDetected(payload);
      },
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

      await this.rabbitmq.publish(RABBITMQ_QUEUES.EMAILS, {
        to: product.vendor.email,
        subject: `Low Stock Alert - ${product.name}`,
        html,
        type: 'low_stock_alert',
        metadata: { productName: product.name, currentStock, variantName },
      });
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
