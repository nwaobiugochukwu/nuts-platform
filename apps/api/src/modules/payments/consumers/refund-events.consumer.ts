import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import type {
  PaymentReconciliationNeededPayload,
  PaymentRefundFailedPayload,
  PaymentRefundedPayload,
} from '@api/infrastructure/messaging/events/event-payloads.types';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import {
  RABBITMQ_QUEUES,
  RABBITMQ_ROUTING_KEYS,
} from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { NotificationPriority, NotificationType, ROLE } from '@prisma/client';

const HANDLED_TYPES = [
  DomainEvents.PAYMENT_REFUNDED,
  DomainEvents.PAYMENT_REFUND_FAILED,
  DomainEvents.PAYMENT_RECONCILIATION_NEEDED,
] as const;

interface NotificationCommand {
  userId: string;
  role: ROLE;
  type: NotificationType;
  title: string;
  message: string;
  priority: NotificationPriority;
  link: string;
  metadata: Record<string, unknown>;
  dedupeKey: string;
}

/**
 * Turns refund outcomes into notices: the customer hears that the refund was processed, and the
 * admins hear when a refund failed or needs attention. The events are written to the outbox in the
 * transaction that changes the refund, so a crash cannot lose them; a redelivery is skipped by
 * event id, and every notice also carries a dedupe key.
 */
@Injectable()
export class RefundEventsConsumer implements OnModuleInit {
  private readonly logger = new Logger(RefundEventsConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunnerService,
    private readonly processed: ProcessedEventService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.REFUND_EVENTS,
      async (raw) => {
        const event = parseEnvelope(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        await this.processed.runOnce('refund-events', event.eventId, () =>
          this.dispatch(event.type, event.payload),
        );
      },
    );
  }

  private dispatch(type: string, payload: unknown): Promise<void> {
    switch (type) {
      case DomainEvents.PAYMENT_REFUNDED:
        return this.handleRefunded(payload as PaymentRefundedPayload);
      case DomainEvents.PAYMENT_REFUND_FAILED:
        return this.handleRefundFailed(payload as PaymentRefundFailedPayload);
      case DomainEvents.PAYMENT_RECONCILIATION_NEEDED:
        return this.handleReconciliationNeeded(
          payload as PaymentReconciliationNeededPayload,
        );
      default:
        // parseEnvelope already limits the types; this guards a future addition to the list.
        this.logger.error(`No handler for ${type}`);
        return Promise.reject(new Error(`No handler for ${type}`));
    }
  }

  private async handleRefunded(payload: PaymentRefundedPayload): Promise<void> {
    // A deleted customer has nobody to tell.
    if (!payload.userId) return;
    await this.enqueue([
      {
        userId: payload.userId,
        role: ROLE.USER,
        type: NotificationType.PAYMENT_REFUNDED,
        title: 'Refund processed',
        message: `Your refund of ${payload.currency.toUpperCase()} ${Number(payload.amount).toFixed(2)} has been processed for order #${payload.orderNumber}.`,
        priority: NotificationPriority.HIGH,
        link: `/order/${payload.orderId}`,
        metadata: {
          orderId: payload.orderId,
          refundId: payload.refundId,
          providerReference: payload.providerReference,
        },
        dedupeKey: `PAYMENT_REFUNDED:${payload.refundId}:USER:${payload.userId}`,
      },
    ]);
  }

  private async handleRefundFailed(
    payload: PaymentRefundFailedPayload,
  ): Promise<void> {
    const admins = await this.activeAdmins();
    await this.enqueue(
      admins.map((adminId) => ({
        userId: adminId,
        role: ROLE.ADMIN,
        type: NotificationType.PAYMENT_FAILED,
        title: 'Refund failed',
        message: `Refund ${payload.providerReference} of ${payload.currency.toUpperCase()} ${Number(payload.amount).toFixed(2)} for order #${payload.orderNumber} failed at the provider (${payload.providerStatus}). The order was restored to its previous state.`,
        priority: NotificationPriority.HIGH,
        link: `/admin/order/${payload.orderId}`,
        metadata: {
          orderId: payload.orderId,
          refundId: payload.refundId,
          providerReference: payload.providerReference,
        },
        dedupeKey: `REFUND_FAILED:${payload.refundId}:ADMIN:${adminId}`,
      })),
    );
  }

  private async handleReconciliationNeeded(
    payload: PaymentReconciliationNeededPayload,
  ): Promise<void> {
    const admins = await this.activeAdmins();
    const isCharge = payload.kind === 'charge';
    const isWallet = payload.kind === 'vendor_wallet';
    const subjectId =
      payload.refundId ??
      (isWallet && payload.vendorId
        ? `${payload.orderId ?? payload.paymentId}:${payload.vendorId}`
        : payload.paymentId);
    // A charge is a customer payment that could not be verified; a refund is money going back out;
    // a vendor wallet case is a refund whose vendor earnings could not be taken back.
    const title = isWallet
      ? 'A vendor wallet needs a manual adjustment'
      : isCharge
        ? 'A payment could not be verified'
        : 'A refund needs attention';
    const message = isWallet
      ? payload.reason
      : isCharge
        ? `A payment could not be verified automatically and needs review: ${payload.reason}`
        : `A refund needs review: ${payload.reason}`;
    await this.enqueue(
      admins.map((adminId) => ({
        userId: adminId,
        role: ROLE.ADMIN,
        type: NotificationType.SYSTEM_ANNOUNCEMENT,
        title,
        message,
        priority: NotificationPriority.HIGH,
        link: payload.orderId
          ? `/admin/order/${payload.orderId}`
          : '/admin/order',
        metadata: {
          kind: payload.kind,
          paymentId: payload.paymentId,
          refundId: payload.refundId,
          vendorId: payload.vendorId,
          attempts: payload.attempts,
        },
        dedupeKey: `RECONCILIATION_NEEDED:${payload.kind}:${subjectId}:ADMIN:${adminId}`,
      })),
    );
  }

  private async activeAdmins(): Promise<string[]> {
    const admins = await this.prisma.admin.findMany({
      where: { isActive: true },
      select: { id: true },
    });
    return admins.map((admin) => admin.id);
  }

  /** The notices are queued as `notification.dispatch` commands in one transaction, all or none. */
  private async enqueue(notices: NotificationCommand[]): Promise<void> {
    if (notices.length === 0) return;
    await this.transactions.run(
      async (ctx) => {
        for (const notice of notices) {
          await ctx.emit(
            'notification',
            notice.dedupeKey,
            RABBITMQ_ROUTING_KEYS.NOTIFICATION_DISPATCH,
            { ...notice },
          );
        }
      },
      { name: 'refund-events.notify' },
    );
  }
}
