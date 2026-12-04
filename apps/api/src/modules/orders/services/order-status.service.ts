import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, PaymentStatus } from '@prisma/client';
import {
  TransactionRunnerService,
  type TransactionContext,
} from '@api/infrastructure/database/transaction-runner.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import {
  assertValidOrderTransition,
  generateStatusNote,
} from '../constants/order-status.constants';
import {
  buildOrderProcessingPayload,
  loadOrderForEvent,
  orderCustomerFields,
  orderEventItems,
  type OrderForEvent,
} from '../utils/order-event-payload.util';

/**
 * Order status changes. The one place that moves an order from one status to the next, so no
 * controller or other service ever updates `order.status` directly.
 */
@Injectable()
export class OrderStatusService {
  constructor(private readonly transactions: TransactionRunnerService) {}

  /**
   * Moves an order to the next status in one transaction: the state machine, the status history,
   * the status event (written in the transaction, so it exists if and only if the change does) and
   * settling vendor earnings on delivery. Handing stock and discounts back on cancellation, and
   * every notice, are consumers of that event (stock-release, voucher-release, order-events).
   *
   * `expiry` marks the system cancelling an unpaid order whose payment window ran out: the fact is
   * then `order.expired` instead of `order.cancelled`.
   */
  async transition(params: {
    orderId: string;
    nextStatus: OrderStatus;
    changedByUserId?: string;
    changedByVendorId?: string;
    changedByAdminId?: string;
    note?: string;
    expiry?: { reason: string };
  }): Promise<string> {
    const {
      orderId,
      nextStatus,
      changedByUserId,
      changedByVendorId,
      changedByAdminId,
      note,
      expiry,
    } = params;

    // Refund states move money, so only the refund workflow may set them (it writes them in the
    // same transaction as the refund). Allowing them here would let an admin or vendor mark an
    // order refunded without any refund happening.
    if (
      nextStatus === OrderStatus.REFUNDED ||
      nextStatus === OrderStatus.REFUND_PENDING
    ) {
      throw new BadRequestException(
        'Refund statuses are set by the refund process. Start a refund instead of changing the status.',
      );
    }

    let originalStatus: OrderStatus | undefined;

    try {
      await this.transactions.run(
        async (ctx) => {
          const tx = ctx.tx;
          const current = await tx.order.findUnique({
            where: {
              id: orderId,
            },
            include: {
              orderItems: true,
              payment: true,
            },
          });

          if (!current) {
            throw new NotFoundException('Order not found');
          }

          originalStatus = current.status;

          if (originalStatus === nextStatus) {
            return;
          }

          /**
           * Keep the state machine in one central place.
           *
           * Never allow controllers to directly update order.status.
           */
          assertValidOrderTransition(originalStatus, nextStatus);

          /**
           * Never silently convert a successful Paystack payment into a
           * "refunded" payment just because somebody cancelled an order.
           */
          if (
            nextStatus === OrderStatus.CANCELLED &&
            current.payment?.status === PaymentStatus.SUCCESS
          ) {
            throw new BadRequestException(
              'A paid order must be refunded through the payment refund workflow.',
            );
          }

          /**
           * Conditional update makes the transition concurrency-safe.
           *
           * If another request changed the status after our read, count=0.
           */
          const updated = await tx.order.updateMany({
            where: {
              id: orderId,
              status: originalStatus,
            },
            data: {
              status: nextStatus,
            },
          });

          if (updated.count !== 1) {
            throw new ConflictException(
              'Order status was updated by another request. Refresh and retry.',
            );
          }

          /**
           * Only transition an unpaid payment to FAILED when the order is
           * cancelled.
           *
           * SUCCESS is deliberately not changed here because a real payment
           * must be refunded through Paystack.
           */
          if (
            current.payment &&
            nextStatus === OrderStatus.CANCELLED &&
            current.payment.status === PaymentStatus.PENDING
          ) {
            await tx.payment.update({
              where: {
                id: current.payment.id,
              },
              data: {
                status: PaymentStatus.FAILED,
              },
            });
          }

          await tx.orderStatusHistory.create({
            data: {
              orderId,
              fromStatus: originalStatus,
              toStatus: nextStatus,
              changedByUserId,
              changedByVendorId,
              changedByAdminId,
              note: generateStatusNote({
                fromStatus: originalStatus,
                toStatus: nextStatus,
                changedByUserId,
                changedByVendorId,
                changedByAdminId,
                manualNote: note?.trim() || undefined,
              }),
            },
          });

          // The fact every consumer reacts to (notices, stock and voucher hand-back), committed with the change.
          await this.publishStatusChangeEvent(ctx, {
            orderId: current.id,
            previousStatus: originalStatus,
            nextStatus,
            expiry,
          });

          // Vendor earnings are settled from pending to available by the wallet-ledger consumer,
          // which reacts to the order.delivered event published above in this transaction.

          /**
           * If a paid order is cancelled, this path should normally not run
           * because paid orders must go through the refund workflow.
           *
           * For an unpaid order there are no vendor pending earnings, so
           * there is nothing to debit.
           */
        },
        { name: 'order.transition-status' },
      );
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith('Invalid order transition:')
      ) {
        throw new BadRequestException(error.message);
      }

      throw error;
    }

    // Referral rewards are not granted here: they are a consumer of the order.delivered event
    // written in the transaction above (ReferralRewardConsumer), so a crash cannot skip them.

    return orderId;
  }

  // ---------------------------------------------------------------------------
  // HELPERS
  // ---------------------------------------------------------------------------

  /**
   * Publishes the fact for the status the order just moved to. It is published for every order,
   * also one whose customer account is gone: stock and vouchers must still be handed back, and the
   * notice consumers skip an order with no customer.
   */
  private async publishStatusChangeEvent(
    ctx: TransactionContext,
    change: {
      orderId: string;
      previousStatus: OrderStatus;
      nextStatus: OrderStatus;
      expiry?: { reason: string };
    },
  ): Promise<void> {
    const { orderId, previousStatus, nextStatus, expiry } = change;
    const order = await loadOrderForEvent(ctx.tx, orderId);
    if (!order) return;

    const aggregate = { type: 'order', id: order.id };
    const base = {
      orderId: order.id,
      orderNumber: order.orderNumber,
      ...orderCustomerFields(order),
    };

    switch (nextStatus) {
      case OrderStatus.CONFIRMED:
        await ctx.publish({
          type: DomainEvents.ORDER_CONFIRMED,
          aggregate,
          payload: base,
        });
        break;

      case OrderStatus.PROCESSING:
        await ctx.publish({
          type: DomainEvents.ORDER_PROCESSING,
          aggregate,
          payload: buildOrderProcessingPayload(order),
        });
        break;

      case OrderStatus.SHIPPED:
        await ctx.publish({
          type: DomainEvents.ORDER_SHIPPED,
          aggregate,
          payload: {
            ...base,
            vendorEmails: this.vendorsOf(order),
            trackingNumber: undefined,
            items: orderEventItems(order),
          },
        });
        break;

      case OrderStatus.DELIVERED:
        await ctx.publish({
          type: DomainEvents.ORDER_DELIVERED,
          aggregate,
          payload: { ...base, items: orderEventItems(order) },
        });
        break;

      case OrderStatus.CANCELLED:
        if (expiry) {
          await ctx.publish({
            type: DomainEvents.ORDER_EXPIRED,
            aggregate,
            actor: { type: 'system' },
            payload: {
              ...base,
              reason: expiry.reason,
              previousStatus,
              items: orderEventItems(order),
            },
          });
        } else {
          await ctx.publish({
            type: DomainEvents.ORDER_CANCELLED,
            aggregate,
            payload: {
              ...base,
              reason: undefined,
              refundProcessed: false,
              previousStatus,
              items: orderEventItems(order),
            },
          });
        }
        break;

      default:
        // REFUND_PENDING and REFUNDED are published by the refund workflow, not here.
        break;
    }
  }

  private vendorsOf(
    order: OrderForEvent,
  ): { vendorId: string; email: string; storeName: string }[] {
    return order.orderItems.map((item) => ({
      vendorId: item.vendor.id,
      email: item.vendor.email,
      storeName: item.vendor.storeName,
    }));
  }
}
