import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { parseEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import type {
  VendorEarningsAvailablePayload,
  WalletLedgerPayload,
} from '@api/infrastructure/messaging/events/event-payloads.types';
import { ProcessedEventService } from '@api/infrastructure/messaging/idempotency/processed-event.service';
import {
  RABBITMQ_QUEUES,
  RABBITMQ_ROUTING_KEYS,
} from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { RabbitMQService } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.service';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  NotificationPriority,
  NotificationType,
  ROLE,
  WalletTransactionReason,
} from '@prisma/client';

const HANDLED_TYPES = [
  DomainEvents.WALLET_CREDITED,
  DomainEvents.WALLET_DEBITED,
  DomainEvents.VENDOR_EARNINGS_AVAILABLE,
] as const;

/**
 * Tells the vendor when money reaches their wallet. No inline vendor earnings notice existed before,
 * so these are new: a sale is credited to pending (`wallet.credited` with reason SALE), a refund takes it back (`wallet.debited`), and the
 * earnings become available on delivery (`vendor.earnings_available`). The settlement also writes a
 * `wallet.credited` (reason COMMISSION), which is skipped here so the vendor gets one notice for it,
 * not two. The notice is queued as a `notification.dispatch` command; a redelivery is skipped by event
 * id, and the notice carries a dedupe key built from the order, so it is never shown twice.
 */
@Injectable()
export class WalletEventsConsumer implements OnModuleInit {
  private readonly logger = new Logger(WalletEventsConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly transactions: TransactionRunnerService,
    private readonly processed: ProcessedEventService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.consume<unknown>(
      RABBITMQ_QUEUES.WALLET_EVENTS,
      async (raw) => {
        const event = parseEnvelope(raw, {
          type: HANDLED_TYPES,
          supportedVersions: [1],
        });
        await this.processed.runOnce('wallet-events', event.eventId, () =>
          this.dispatch(event.type, event.payload),
        );
      },
    );
  }

  private dispatch(type: string, payload: unknown): Promise<void> {
    switch (type) {
      case DomainEvents.WALLET_CREDITED:
        return this.handleCredited(payload as WalletLedgerPayload);
      case DomainEvents.WALLET_DEBITED:
        return this.handleDebited(payload as WalletLedgerPayload);
      case DomainEvents.VENDOR_EARNINGS_AVAILABLE:
        return this.handleEarningsAvailable(
          payload as VendorEarningsAvailablePayload,
        );
      default:
        // parseEnvelope already limits the types; this guards a future addition to the list.
        this.logger.error(`No handler for ${type}`);
        return Promise.reject(new Error(`No handler for ${type}`));
    }
  }

  private async handleCredited(payload: WalletLedgerPayload): Promise<void> {
    // Only the sale credit is news; the settlement is announced by vendor.earnings_available.
    if (payload.reason !== WalletTransactionReason.SALE) return;
    await this.enqueue({
      userId: payload.vendorId,
      role: ROLE.VENDOR,
      type: NotificationType.PAYMENT_RECEIVED,
      title: 'Earnings credited',
      message: `${this.money(payload.currency, payload.amount)} from a new sale was added to your pending earnings. It becomes available when the order is delivered.`,
      priority: NotificationPriority.MEDIUM,
      link: '/vendor/wallet',
      metadata: {
        orderId: payload.referenceId,
        walletId: payload.walletId,
        amount: payload.amount,
      },
      dedupeKey: `WALLET_CREDITED:${payload.referenceId}:VENDOR:${payload.vendorId}`,
    });
  }

  private async handleDebited(payload: WalletLedgerPayload): Promise<void> {
    await this.enqueue({
      userId: payload.vendorId,
      role: ROLE.VENDOR,
      type: NotificationType.PAYMENT_REFUNDED,
      title: 'Earnings reversed',
      message: `${this.money(payload.currency, payload.amount)} was taken back from your pending earnings because an order was refunded.`,
      priority: NotificationPriority.MEDIUM,
      link: '/vendor/wallet',
      metadata: {
        orderId: payload.referenceId,
        walletId: payload.walletId,
        amount: payload.amount,
      },
      dedupeKey: `WALLET_DEBITED:${payload.referenceId}:VENDOR:${payload.vendorId}`,
    });
  }

  private async handleEarningsAvailable(
    payload: VendorEarningsAvailablePayload,
  ): Promise<void> {
    await this.enqueue({
      userId: payload.vendorId,
      role: ROLE.VENDOR,
      type: NotificationType.PAYMENT_RECEIVED,
      title: 'Earnings available',
      message: `${this.money(payload.currency, payload.amount)} is now available in your wallet.`,
      priority: NotificationPriority.MEDIUM,
      link: '/vendor/wallet',
      metadata: {
        orderId: payload.orderId,
        walletId: payload.walletId,
        amount: payload.amount,
      },
      dedupeKey: `EARNINGS_AVAILABLE:${payload.orderId}:VENDOR:${payload.vendorId}`,
    });
  }

  private money(currency: string, amount: string): string {
    return `${currency.toUpperCase()} ${amount}`;
  }

  /** The notice is queued as a `notification.dispatch` command in a transaction of its own. */
  private async enqueue(notice: {
    userId: string;
    dedupeKey: string;
    [key: string]: unknown;
  }): Promise<void> {
    await this.transactions.run(
      async (ctx) => {
        await ctx.emit(
          'notification',
          notice.dedupeKey,
          RABBITMQ_ROUTING_KEYS.NOTIFICATION_DISPATCH,
          { ...notice },
        );
      },
      { name: 'wallet-events.notify' },
    );
  }
}
