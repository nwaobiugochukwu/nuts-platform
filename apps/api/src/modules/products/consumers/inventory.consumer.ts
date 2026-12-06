import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { StockMovementReason } from '@prisma/client';
import {
  applyStockChange,
  setStockTo,
  type StockChangeResult,
} from '@api/modules/inventory/utils/stock-ledger.util';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { RABBITMQ_QUEUES } from '../../../infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '../../../infrastructure/messaging/rabbitmq/rabbitmq.service';
import { ProcessedEventService } from '../../../infrastructure/messaging/idempotency/processed-event.service';
import { publishStockChange } from '../utils/stock-events.util';

export interface InventoryQueuePayload {
  productId: string;
  variantId?: string | null;
  adjustment: number;
  reason: string;
  createdBy?: string;
  timestamp?: string | number | Date;
}

@Injectable()
export class InventoryConsumer implements OnModuleInit {
  private readonly logger = new Logger(InventoryConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunnerService,
    private readonly processed: ProcessedEventService,
  ) {}

  async onModuleInit() {
    await this.rabbitmq.consume<InventoryQueuePayload>(
      RABBITMQ_QUEUES.INVENTORY,
      async (payload, message) => {
        if (!payload || !payload.productId) return;
        // A redelivered adjustment must not be applied twice.
        await this.processed.runOnce(
          'inventory',
          message?.properties?.messageId as string | undefined,
          () =>
            this.applyAdjustment(
              payload,
              message?.properties?.messageId as string | undefined,
            ),
        );
      },
    );
  }

  /**
   * Applies the adjustment through the stock ledger inside one transaction, so two adjustments to the same
   * item (two worker replicas, or two messages in flight) both count and each leaves an explained ledger
   * line. Stock never goes below zero: a reduction larger than what is there takes the stock to zero
   * instead. A failure is thrown, so the queue retries it instead of losing the adjustment.
   */
  private async applyAdjustment(
    payload: InventoryQueuePayload,
    messageId?: string,
  ): Promise<void> {
    const reason = payload.reason || 'Inventory adjustment';
    const variantId = payload.variantId ?? null;

    const result = await this.transactions.run(
      async (ctx) => {
        const tx = ctx.tx;
        const base = {
          productId: payload.productId,
          variantId,
          reason: StockMovementReason.ADMIN_ADJUSTMENT,
          actorType: 'system' as const,
          actorId: payload.createdBy ?? 'rabbitmq-inventory-worker',
          note: reason,
        };

        let change: StockChangeResult | { status: 'unchanged'; stock: number } =
          await applyStockChange(tx, {
            ...base,
            quantity: payload.adjustment,
            ...(messageId ? { idempotencyKey: `inventory:${messageId}` } : {}),
          });
        if (change.status === 'insufficient') {
          change = await setStockTo(tx, { ...base, target: 0 });
        }
        if (change.status === 'missing') return null; // the product or variant no longer exists
        if (change.status !== 'applied') return null; // repeated message, or nothing to change

        const product = await tx.product.findUnique({
          where: { id: payload.productId },
          select: { lowStockThreshold: true },
        });
        // Same transaction as the stock change: stock.adjusted plus whatever the low-stock rule says.
        await publishStockChange(ctx, {
          productId: payload.productId,
          variantId,
          oldStock: change.oldStock,
          newStock: change.newStock,
          lowStockThreshold: product?.lowStockThreshold,
          reason,
          actor: payload.createdBy
            ? { type: 'user', id: payload.createdBy }
            : undefined,
        });
        return { oldStock: change.oldStock, newStock: change.newStock };
      },
      { name: 'inventory.apply-adjustment' },
    );

    if (result) {
      this.logger.log(
        `Adjusted inventory for product ${payload.productId}: ${result.oldStock} -> ${result.newStock} (${payload.adjustment})`,
      );
    }
  }
}
