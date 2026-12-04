import type { Prisma } from '@prisma/client';
import type {
  OrderCustomerFields,
  OrderEventItem,
  OrderProcessingPayload,
} from '@api/infrastructure/messaging/events/event-payloads.types';

/** What the order events are built from: the customer, the lines with their names, and the payment currency. */
export const orderEventInclude = {
  user: { select: { id: true, email: true, firstName: true } },
  payment: { select: { currency: true } },
  orderItems: {
    include: {
      product: { select: { name: true } },
      variant: { select: { options: true } },
      vendor: { select: { id: true, email: true, storeName: true } },
    },
  },
} satisfies Prisma.OrderInclude;

export type OrderForEvent = Prisma.OrderGetPayload<{
  include: typeof orderEventInclude;
}>;

/** Reads an order with everything an order event needs, inside the transaction that changes it. */
export function loadOrderForEvent(
  tx: Prisma.TransactionClient,
  orderId: string,
): Promise<OrderForEvent | null> {
  return tx.order.findUnique({
    where: { id: orderId },
    include: orderEventInclude,
  });
}

export function orderCustomerFields(order: OrderForEvent): OrderCustomerFields {
  return {
    userId: order.user?.id ?? null,
    userEmail: order.user?.email ?? null,
    userFirstName: order.user?.firstName ?? null,
  };
}

export function orderEventItems(order: OrderForEvent): OrderEventItem[] {
  return order.orderItems.map((item) => ({
    productName: item.product.name,
    quantity: item.quantity,
    unitPrice: Number(item.unitPrice),
    totalPrice: Number(item.totalPrice),
    variantOptions: item.variant
      ? (item.variant.options as { name: string; value: string }[])
      : undefined,
  }));
}

/** The summary the vendor and admin notices are built from (order.paid and order.processing). */
export function buildOrderProcessingPayload(
  order: OrderForEvent,
  fallbackCurrency = 'NGN',
): OrderProcessingPayload {
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    ...orderCustomerFields(order),
    totalAmount: Number(order.totalAmount),
    finalAmount: Number(order.finalAmount),
    currency: order.payment?.currency ?? fallbackCurrency,
    vendorIds: [...new Set(order.orderItems.map((item) => item.vendorId))],
    items: orderEventItems(order),
    shippingAddress: order.shippingAddress ?? '',
  };
}
