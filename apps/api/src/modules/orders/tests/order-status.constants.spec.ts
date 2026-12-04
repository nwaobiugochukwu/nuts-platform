import { OrderStatus } from '@prisma/client';
import {
  MULTI_VENDOR_STATUS_MESSAGE,
  ORDER_STATUS_TRANSITIONS,
  SHIPPING_ADDRESS_EDITABLE_STATUSES,
  STOCK_RESTORE_FROM_STATUSES,
  shouldRestoreStock,
  vendorMayChangeOrderStatus,
} from '../constants/order-status.constants';

describe('stock hand-back on cancellation', () => {
  it('covers every status an order can be cancelled from (checkout deducts stock for all of them)', () => {
    const cancellableFrom = Object.entries(ORDER_STATUS_TRANSITIONS)
      .filter(([, next]) => next.includes(OrderStatus.CANCELLED))
      .map(([from]) => from as OrderStatus);

    expect([...STOCK_RESTORE_FROM_STATUSES].sort()).toEqual(
      [...cancellableFrom].sort(),
    );
  });

  it('restores stock when a CONFIRMED order is cancelled', () => {
    expect(
      shouldRestoreStock(OrderStatus.CONFIRMED, OrderStatus.CANCELLED),
    ).toBe(true);
  });

  it.each([OrderStatus.PENDING, OrderStatus.PROCESSING])(
    'restores stock when a %s order is cancelled',
    (from) => {
      expect(shouldRestoreStock(from, OrderStatus.CANCELLED)).toBe(true);
    },
  );

  it('does not restore stock for a move that is not a cancellation', () => {
    expect(
      shouldRestoreStock(OrderStatus.CONFIRMED, OrderStatus.PROCESSING),
    ).toBe(false);
  });
});

describe('when the customer may change the delivery address', () => {
  it('allows it until the order ships, and not after', () => {
    expect([...SHIPPING_ADDRESS_EDITABLE_STATUSES].sort()).toEqual(
      [
        OrderStatus.PENDING,
        OrderStatus.CONFIRMED,
        OrderStatus.PROCESSING,
      ].sort(),
    );
    for (const blocked of [
      OrderStatus.SHIPPED,
      OrderStatus.DELIVERED,
      OrderStatus.CANCELLED,
      OrderStatus.REFUND_PENDING,
      OrderStatus.REFUNDED,
    ]) {
      expect(SHIPPING_ADDRESS_EDITABLE_STATUSES).not.toContain(blocked);
    }
  });
});

describe('vendorMayChangeOrderStatus', () => {
  it('allows a vendor that is the only vendor on the order', () => {
    expect(vendorMayChangeOrderStatus(['v1'])).toBe(true);
    expect(vendorMayChangeOrderStatus(['v1', 'v1', 'v1'])).toBe(true);
  });

  it('blocks a vendor when another vendor also has items on the order', () => {
    expect(vendorMayChangeOrderStatus(['v1', 'v2'])).toBe(false);
    expect(vendorMayChangeOrderStatus(['v1', 'v1', 'v2'])).toBe(false);
  });

  it('explains that the platform manages multi-vendor orders', () => {
    expect(MULTI_VENDOR_STATUS_MESSAGE).toMatch(/more than one vendor/);
  });
});
