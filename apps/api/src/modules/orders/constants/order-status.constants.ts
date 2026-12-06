import { BadRequestException } from '@nestjs/common';
import { OrderStatus, PaymentStatus } from '@prisma/client';

export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.PENDING]: [
    OrderStatus.CONFIRMED,
    OrderStatus.PROCESSING,
    OrderStatus.CANCELLED,
  ],
  [OrderStatus.CONFIRMED]: [OrderStatus.PROCESSING, OrderStatus.CANCELLED],
  [OrderStatus.PROCESSING]: [OrderStatus.SHIPPED, OrderStatus.CANCELLED],
  [OrderStatus.SHIPPED]: [OrderStatus.DELIVERED],
  [OrderStatus.DELIVERED]: [OrderStatus.REFUNDED],
  [OrderStatus.CANCELLED]: [],
  [OrderStatus.REFUND_PENDING]: [OrderStatus.REFUNDED],
  [OrderStatus.REFUNDED]: [],
};

/**
 * Statuses an order can be cancelled from, all of which hold stock that checkout deducted: it is
 * deducted when the order is placed, so PENDING, CONFIRMED and PROCESSING orders all hand it back.
 */
export const STOCK_RESTORE_FROM_STATUSES: OrderStatus[] = [
  OrderStatus.PENDING,
  OrderStatus.CONFIRMED,
  OrderStatus.PROCESSING,
];

/**
 * Statuses where the customer may still change the delivery address. Once the order ships (and
 * after it is delivered, cancelled, or in a refund) the delivery and the money have moved on.
 */
export const SHIPPING_ADDRESS_EDITABLE_STATUSES: OrderStatus[] = [
  OrderStatus.PENDING,
  OrderStatus.CONFIRMED,
  OrderStatus.PROCESSING,
];

export function assertValidOrderTransition(
  from: OrderStatus,
  to: OrderStatus,
): void {
  if (from === to) return;
  const allowed = ORDER_STATUS_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new BadRequestException(
      `Invalid order transition: ${from} → ${to}. Allowed transitions from ${from}: ${ORDER_STATUS_TRANSITIONS[from].length ? ORDER_STATUS_TRANSITIONS[from].join(', ') : 'none'}`,
    );
  }
}

export function shouldRestoreStock(
  from: OrderStatus,
  to: OrderStatus,
): boolean {
  return (
    to === OrderStatus.CANCELLED && STOCK_RESTORE_FROM_STATUSES.includes(from)
  );
}

export function resolvePaymentStatusAfterOrderChange(
  current: PaymentStatus,
  nextOrderStatus: OrderStatus,
): PaymentStatus | null {
  if (nextOrderStatus === OrderStatus.CANCELLED) {
    if (current === PaymentStatus.SUCCESS) return PaymentStatus.REFUNDED;
    if (current === PaymentStatus.PENDING) return PaymentStatus.FAILED;
    return null;
  }

  if (
    nextOrderStatus === OrderStatus.DELIVERED &&
    current === PaymentStatus.PENDING
  ) {
    return PaymentStatus.SUCCESS;
  }

  return null;
}

export function generateStatusNote(params: {
  fromStatus: OrderStatus;
  toStatus: OrderStatus;
  changedByAdminId?: string;
  changedByVendorId?: string;
  changedByUserId?: string;
  manualNote?: string;
}): string {
  const {
    fromStatus,
    toStatus,
    changedByAdminId,
    changedByVendorId,
    changedByUserId,
    manualNote,
  } = params;

  let note: string;

  if (changedByAdminId) {
    note = `Status updated by admin`;
  } else if (changedByVendorId) {
    if (toStatus === OrderStatus.SHIPPED) {
      note = 'Order shipped';
    } else if (toStatus === OrderStatus.DELIVERED) {
      note = 'Order delivered';
    } else {
      note = 'Status updated by vendor';
    }
  } else if (changedByUserId) {
    if (toStatus === OrderStatus.CANCELLED) {
      note = 'Cancelled by customer';
    } else {
      note = 'Status updated';
    }
  } else {
    // System-triggered transition (e.g., payment confirmed or auto-expired)
    if (
      fromStatus === OrderStatus.PENDING &&
      toStatus === OrderStatus.PROCESSING
    ) {
      note = 'Payment confirmed';
    } else if (
      fromStatus === OrderStatus.PENDING &&
      toStatus === OrderStatus.CANCELLED
    ) {
      note = 'Cancelled automatically';
    } else if (toStatus === OrderStatus.REFUND_PENDING) {
      note = 'Refund requested';
    } else if (toStatus === OrderStatus.REFUNDED) {
      note = 'Refund processed';
    } else {
      note = 'Status updated';
    }
  }

  if (manualNote) {
    note += ` — ${manualNote}`;
  }

  return note;
}

/**
 * A vendor may only move an order to SHIPPED or DELIVERED on its own when it is
 * the only vendor on the order. On a multi-vendor order one vendor's action
 * would otherwise mark every other vendor's items shipped or delivered and
 * release their earnings, so only platform staff (admin) may do it until the
 * fulfillment module moves each vendor's items through NUTS House separately.
 */
export function vendorMayChangeOrderStatus(
  vendorIdsOnOrder: readonly string[],
): boolean {
  return new Set(vendorIdsOnOrder).size <= 1;
}

export const MULTI_VENDOR_STATUS_MESSAGE =
  'This order contains items from more than one vendor, so its shipping status is managed by the platform. Hand your items over for fulfilment and the platform will update the order.';
