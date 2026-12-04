import { Injectable, Logger } from '@nestjs/common';
import { OrderStatus, PaymentStatus, Prisma } from '@prisma/client';
import { PAYSTACK_SUCCESS_STATUS } from '@api/common/constants/payment.constants';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import {
  TransactionRunnerService,
  type TransactionContext,
} from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import type {
  PaymentConfirmedPayload,
  PaymentFailedPayload,
  PaymentReconciliationNeededPayload,
} from '@api/infrastructure/messaging/events/event-payloads.types';
import { generateStatusNote } from '@api/modules/orders/constants/order-status.constants';
import {
  buildOrderProcessingPayload,
  loadOrderForEvent,
} from '@api/modules/orders/utils/order-event-payload.util';
import type { PaymentResponseDto } from '../dto/payment-response.dto';
import type { PaystackWebhookEvent } from '../types/paystack.types';
import { toPaystackAmount } from '../utils/payment-money.util';
import { toPaymentResponse } from '../utils/payment-response.util';
import { PaystackClientService } from './paystack-client.service';

/**
 * Turns a provider's "the customer paid" into the local facts, exactly once: the payment becomes
 * SUCCESS, the order starts processing, the vendors' earnings are credited as pending, and the
 * events that follow are written in the same transaction; the emails and notices are sent by the
 * consumers that react to those events. The payment's
 * PENDING to SUCCESS change is the concurrency gate: of two deliveries of the same charge only one
 * wins it and the other changes nothing.
 */
@Injectable()
export class PaymentConfirmationService {
  private readonly logger = new Logger(PaymentConfirmationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunnerService,
    private readonly paystack: PaystackClientService,
  ) {}

  /**
   * Confirms a payment by its provider reference. Returns the payment, or null when it cannot be
   * confirmed (unknown, not paid, or the amount or currency does not match what we asked for).
   */
  async confirm(
    reference: string,
    webhookData?: PaystackWebhookEvent['data'],
    orderIdFallback?: string,
    zeroTotal = false,
    options?: { throwOnProviderError?: boolean },
  ): Promise<PaymentResponseDto | null> {
    /**
     * transactionReference is @unique in Prisma.
     * If not found by reference directly, fallback to orderId if available.
     */
    let payment = await this.prisma.payment.findUnique({
      where: {
        transactionReference: reference,
      },
    });

    if (!payment && orderIdFallback) {
      payment = await this.prisma.payment.findFirst({
        where: {
          orderId: orderIdFallback,
        },
      });
    }

    if (!payment) {
      return null;
    }

    if (payment.status === PaymentStatus.SUCCESS) {
      return toPaymentResponse(payment);
    }

    if (payment.status === PaymentStatus.REFUNDED) {
      return toPaymentResponse(payment);
    }

    if (payment.status === PaymentStatus.REFUND_PENDING) {
      return toPaymentResponse(payment);
    }

    const charge = await this.verifyCharge(
      payment,
      reference,
      webhookData,
      zeroTotal,
      options,
    );
    if (!charge) return null;

    const { updated, orderMovedToProcessing } = await this.settle(
      payment,
      charge.chargeId,
      reference,
    );

    if (!orderMovedToProcessing) {
      this.logger.error(
        `Payment ${updated.id} was captured but order ${payment.orderId} did not move from PENDING to PROCESSING. Vendor earnings were not credited; reconciliation is required.`,
      );
    }

    return toPaymentResponse(updated);
  }

  /**
   * Never trust unverified payload amounts directly: ask Paystack to verify the transaction. If
   * that call times out or is unreachable but we hold a signed webhook proving charge.success, use
   * the webhook. Returns null (marking the payment FAILED when the provider says it failed or the
   * amount or currency is wrong) unless the charge is confirmed for the amount we expect.
   */
  private async verifyCharge(
    payment: Prisma.PaymentGetPayload<object>,
    reference: string,
    webhookData: PaystackWebhookEvent['data'] | undefined,
    zeroTotal: boolean,
    options?: { throwOnProviderError?: boolean },
  ): Promise<{ chargeId: string } | null> {
    // A zero-total order has no provider transaction to verify. This branch
    // is gated on the stored amount being zero, never on caller input alone.
    let verified =
      zeroTotal && new Prisma.Decimal(payment.amount).isZero()
        ? ({
            status: true,
            message: 'No charge required (zero-total order)',
            data: {
              status: PAYSTACK_SUCCESS_STATUS,
              reference,
              amount: 0,
              currency: payment.currency,
              paid_at: new Date().toISOString(),
            },
          } as Awaited<ReturnType<PaystackClientService['verifyTransaction']>>)
        : await this.paystack.verifyTransaction(reference, {
            throwOnError: options?.throwOnProviderError,
          });

    if (
      (!verified?.status ||
        !verified.data ||
        verified.data.status !== PAYSTACK_SUCCESS_STATUS) &&
      webhookData &&
      (webhookData.status === PAYSTACK_SUCCESS_STATUS ||
        webhookData.status === 'success')
    ) {
      this.logger.log(
        `Paystack verification API returned non-success or timed out; utilizing cryptographically signed webhook data for reference ${reference}.`,
      );
      verified = {
        status: true,
        message: 'Verified via cryptographically signed webhook payload',
        data: {
          id: typeof webhookData.id === 'number' ? webhookData.id : undefined,
          status: PAYSTACK_SUCCESS_STATUS,
          reference: webhookData.reference ?? reference,
          amount: Number(webhookData.amount),
          currency: webhookData.currency ?? payment.currency,
          paid_at: webhookData.paid_at ?? new Date().toISOString(),
        },
      };
    }

    if (
      !verified?.status ||
      !verified.data ||
      verified.data.status !== PAYSTACK_SUCCESS_STATUS
    ) {
      if (verified?.data?.status === 'failed') {
        await this.failPending(
          payment.id,
          'The payment provider reported the charge as failed.',
        );
      }

      return null;
    }

    const expectedAmount = toPaystackAmount(payment.amount);

    const receivedCurrency = verified.data.currency?.toUpperCase();

    const expectedCurrency = payment.currency.toUpperCase();

    if (
      verified.data.amount !== expectedAmount ||
      (receivedCurrency && receivedCurrency !== expectedCurrency)
    ) {
      this.logger.error(
        `Paystack verification mismatch for ${reference}. Expected ${expectedAmount} ${expectedCurrency}; received ${verified.data.amount} ${receivedCurrency}`,
      );

      await this.failPending(payment.id, 'The payment could not be verified.');

      return null;
    }

    return { chargeId: String(verified.data.id ?? reference) };
  }

  /** The one transaction that records a confirmed charge. */
  private async settle(
    payment: Prisma.PaymentGetPayload<object>,
    chargeId: string,
    reference: string,
  ): Promise<{
    updated: Prisma.PaymentGetPayload<object>;
    orderMovedToProcessing: boolean;
  }> {
    const { updated, orderMovedToProcessing } = await this.transactions.run(
      async (ctx) => {
        const tx = ctx.tx;
        let orderMovedToProcessing = false;
        const claimed = await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: PaymentStatus.PENDING,
          },
          data: {
            status: PaymentStatus.SUCCESS,

            transactionId: chargeId,

            paymentMethod: 'paystack',
          },
        });

        if (claimed.count === 0) {
          /**
           * Another webhook/callback already processed this payment.
           */
          const currentPayment = await tx.payment.findUniqueOrThrow({
            where: {
              id: payment.id,
            },
          });

          if (
            currentPayment.status !== PaymentStatus.SUCCESS &&
            currentPayment.status !== PaymentStatus.REFUNDED
          ) {
            const currentOrder = await tx.order.findUnique({
              where: { id: payment.orderId },
              select: { status: true },
            });
            await ctx.audit({
              action: 'PAYMENT_CAPTURED_AFTER_PAYMENT_TERMINAL',
              entity: 'PAYMENT',
              entityId: payment.id,
              userId: payment.userId ?? undefined,
              payload: {
                orderId: payment.orderId,
                paymentStatus: currentPayment.status,
                orderStatus: currentOrder?.status ?? null,
                amount: Number(payment.amount),
                currency: payment.currency,
                reference,
                settlementRequiresReview: true,
              },
            });
          }

          return { updated: currentPayment, orderMovedToProcessing: false };
        }

        /**
         * Payment succeeded.
         *
         * Move order from PENDING -> PROCESSING atomically.
         */
        const orderUpdated = await tx.order.updateMany({
          where: {
            id: payment.orderId,
            status: OrderStatus.PENDING,
          },
          data: {
            status: OrderStatus.PROCESSING,
          },
        });

        if (orderUpdated.count === 1) {
          orderMovedToProcessing = true;

          await tx.orderStatusHistory.create({
            data: {
              orderId: payment.orderId,

              fromStatus: OrderStatus.PENDING,

              toStatus: OrderStatus.PROCESSING,

              note: generateStatusNote({
                fromStatus: OrderStatus.PENDING,

                toStatus: OrderStatus.PROCESSING,
              }),
            },
          });

          /**
           * The cart was already marked checkedOut during order creation.
           *
           * We therefore do NOT delete cart items here.
           *
           * This keeps payment confirmation idempotent and avoids destroying
           * data unnecessarily.
           */
        }

        /**
         * Only the transaction that successfully changed payment PENDING -> SUCCESS reaches this
         * point, so the order.paid event below (which the wallet-ledger consumer credits vendor
         * earnings from) is published exactly once.
         */
        const order = await tx.order.findUnique({
          where: {
            id: payment.orderId,
          },
          select: {
            orderNumber: true,
            status: true,
            orderItems: {
              select: {
                productId: true,
                vendorId: true,
                quantity: true,
                unitPrice: true,
                recommendationContext: true,
              },
            },
          },
        });

        if (order && orderMovedToProcessing) {
          const attributedPurchases = order.orderItems.flatMap((item) => {
            const value = item.recommendationContext;
            if (!value || typeof value !== 'object' || Array.isArray(value)) {
              return [];
            }
            const context = value as Record<string, unknown>;
            if (
              typeof context.requestId !== 'string' ||
              typeof context.surface !== 'string' ||
              typeof context.rankerVersion !== 'string' ||
              typeof context.position !== 'number' ||
              typeof context.sessionId !== 'string'
            ) {
              return [];
            }
            return [
              {
                eventType: 'PURCHASE',
                surface: context.surface,
                requestId: context.requestId,
                rankerVersion: context.rankerVersion,
                position: context.position,
                productId: item.productId,
                vendorId: item.vendorId,
                userId: payment.userId,
                sessionId: context.sessionId,
              },
            ];
          });
          if (attributedPurchases.length > 0) {
            await tx.recommendationEvent.createMany({
              data: attributedPurchases,
            });
          }

          // Vendor earnings are credited to pending by the wallet-ledger consumer, which reacts to
          // the order.paid event published below in this transaction.
        }

        if (orderMovedToProcessing) {
          // Facts for the notification and email consumers, committed or rolled back with this change.
          await this.publishOrderPaidEvent(ctx, payment);
          await this.publishPaymentConfirmedEvent(ctx, payment.id);

          // The expiry timer is told by the order-payment-expiry trigger consumer from order.paid.
        }

        await ctx.audit({
          action: orderMovedToProcessing
            ? 'PAYMENT_CONFIRMED'
            : 'PAYMENT_CAPTURED_ORDER_NOT_PENDING',
          entity: 'PAYMENT',
          entityId: payment.id,
          userId: payment.userId ?? undefined,
          payload: {
            orderId: payment.orderId,
            orderStatus: order?.status ?? null,
            settlementRequiresReview: !orderMovedToProcessing,
            amount: Number(payment.amount),
            currency: payment.currency,
            reference,
          },
        });
        return {
          updated: await tx.payment.findUniqueOrThrow({
            where: { id: payment.id },
          }),
          orderMovedToProcessing,
        };
      },
      { name: 'payment.confirm' },
    );
    return { updated, orderMovedToProcessing };
  }

  /**
   * One verification round for the payment-verification workflow.
   *
   * - `settled`: the payment is no longer PENDING (before or because of this call: the shared settle
   *   path publishes `payment.confirmed` / `payment.failed` in its own transaction).
   * - `pending`: the provider does not say it is paid or failed yet.
   * - `needs_review`: the money arrived for an order that is no longer PENDING (cancelled or expired).
   *   Nothing is settled automatically; the caller flags it for a person.
   *
   * A provider error is thrown (not swallowed), so Temporal retries the activity.
   */
  async verifyPendingForWorkflow(
    paymentId: string,
  ): Promise<'settled' | 'pending' | 'needs_review'> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { order: { select: { status: true } } },
    });
    if (!payment || payment.status !== PaymentStatus.PENDING) return 'settled';
    const reference = payment.transactionReference;
    if (!reference) return 'pending';

    if (payment.order.status !== OrderStatus.PENDING) {
      // The order is dead: confirming would take the money without an order to fulfil.
      const verified = await this.paystack.verifyTransaction(reference, {
        throwOnError: true,
      });
      return verified?.status &&
        verified.data?.status === PAYSTACK_SUCCESS_STATUS
        ? 'needs_review'
        : 'settled';
    }

    await this.confirm(reference, undefined, undefined, false, {
      throwOnProviderError: true,
    });
    const after = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: { status: true },
    });
    return !after || after.status !== PaymentStatus.PENDING
      ? 'settled'
      : 'pending';
  }

  /**
   * Flags a charge for a person: publishes `payment.reconciliation_needed` (kind `charge`) in a
   * transaction. Does nothing when the payment is gone or already resolved. The payment status is
   * left as it is. Returns true when the event was published.
   */
  async flagChargeForReview(
    paymentId: string,
    reason: string,
    attempts: number,
  ): Promise<boolean> {
    return this.transactions.run(
      async (ctx) => {
        const payment = await ctx.tx.payment.findUnique({
          where: { id: paymentId },
          select: { id: true, orderId: true, status: true, userId: true },
        });
        if (!payment) return false;
        if (payment.status !== PaymentStatus.PENDING) return false;
        await ctx.audit({
          action: 'PAYMENT_NEEDS_REVIEW',
          entity: 'PAYMENT',
          entityId: payment.id,
          userId: payment.userId ?? undefined,
          payload: { orderId: payment.orderId, attempts, reason },
        });
        await ctx.publish({
          type: DomainEvents.PAYMENT_RECONCILIATION_NEEDED,
          aggregate: { type: 'payment', id: payment.id },
          actor: { type: 'system' },
          payload: {
            kind: 'charge',
            paymentId: payment.id,
            orderId: payment.orderId,
            attempts,
            reason,
          } satisfies PaymentReconciliationNeededPayload,
        });
        return true;
      },
      { name: 'payment.flag-charge-for-review' },
    );
  }

  async markFailed(reference: string, reason?: string): Promise<void> {
    const payment = await this.prisma.payment.findFirst({
      where: {
        transactionReference: reference,
        status: PaymentStatus.PENDING,
      },
      select: { id: true },
    });

    if (!payment) return;

    await this.failPending(payment.id, reason);
  }

  /**
   * PENDING to FAILED and the `payment.failed` event commit together: only the call that actually
   * moved the payment publishes, so a redelivery or a second path cannot announce it twice.
   */
  private async failPending(paymentId: string, reason?: string): Promise<void> {
    await this.transactions.run(
      async (ctx) => {
        const tx = ctx.tx;
        const moved = await tx.payment.updateMany({
          where: {
            id: paymentId,
            status: PaymentStatus.PENDING,
          },
          data: {
            status: PaymentStatus.FAILED,
          },
        });
        if (moved.count !== 1) return;

        const payment = await tx.payment.findUnique({
          where: { id: paymentId },
          include: {
            user: { select: { id: true, email: true, firstName: true } },
            order: { select: { orderNumber: true } },
          },
        });
        if (!payment?.user || !payment.order) return;

        const payload: PaymentFailedPayload = {
          paymentId: payment.id,
          orderId: payment.orderId,
          orderNumber: payment.order.orderNumber,
          userId: payment.user.id,
          userEmail: payment.user.email,
          userFirstName: payment.user.firstName,
          reason,
        };
        await ctx.publish({
          type: DomainEvents.PAYMENT_FAILED,
          aggregate: { type: 'payment', id: payment.id },
          payload,
        });
      },
      { name: 'payment.mark-failed' },
    );
  }

  /**
   * `order.paid` is the settlement fact: the payment became SUCCESS and the order moved from
   * PENDING to PROCESSING in this transaction. (`order.processing` means a later, explicit move.)
   */
  private async publishOrderPaidEvent(
    ctx: TransactionContext,
    payment: Prisma.PaymentGetPayload<object>,
  ): Promise<void> {
    const order = await loadOrderForEvent(ctx.tx, payment.orderId);
    if (!order) return;

    await ctx.publish({
      type: DomainEvents.ORDER_PAID,
      aggregate: { type: 'order', id: order.id },
      payload: {
        ...buildOrderProcessingPayload(order, payment.currency),
        paymentId: payment.id,
      },
    });
  }

  private async publishPaymentConfirmedEvent(
    ctx: TransactionContext,
    paymentId: string,
  ): Promise<void> {
    const payment = await ctx.tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
          },
        },
        order: {
          select: {
            orderNumber: true,
          },
        },
      },
    });

    if (!payment || !payment.user || !payment.order) return;

    const payload: PaymentConfirmedPayload = {
      paymentId: payment.id,
      orderId: payment.orderId,
      orderNumber: payment.order.orderNumber,
      userId: payment.user.id,
      userEmail: payment.user.email,
      userFirstName: payment.user.firstName,
      amount: Number(payment.amount),
      currency: payment.currency,
      paymentReference: payment.transactionReference ?? '',
    };

    await ctx.publish({
      type: DomainEvents.PAYMENT_CONFIRMED,
      aggregate: { type: 'payment', id: paymentId },
      payload,
    });
  }
}
