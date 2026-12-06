import {
  StoreDropOffStatus,
  OrderStatus,
  DeliveryStatus,
} from '@prisma/client';
import {
  canNutsHouseCheckIn,
  isDeliveryDelayed,
  canVendorDropOff,
  dropOffDueAt,
  NUTS_HOUSE_DELIVERY_STEPS,
  isLate,
  orderStatusForDelivery,
  deliveryStatusFromDropOffs,
} from '../utils/fulfillment-status.util';

const h = (status: StoreDropOffStatus) => ({ status });

describe('deliveryStatusFromDropOffs', () => {
  it('waits while any drop-off that counts is not accepted', () => {
    expect(
      deliveryStatusFromDropOffs(DeliveryStatus.AWAITING_ITEMS, [
        h(StoreDropOffStatus.ACCEPTED),
        h(StoreDropOffStatus.AWAITING_DROP_OFF),
      ]),
    ).toBe(DeliveryStatus.AWAITING_ITEMS);
    expect(
      deliveryStatusFromDropOffs(DeliveryStatus.AWAITING_ITEMS, [
        h(StoreDropOffStatus.ACCEPTED),
        h(StoreDropOffStatus.DROPPED_OFF),
      ]),
    ).toBe(DeliveryStatus.AWAITING_ITEMS);
  });

  it('is ready to pack once every counting drop-off is accepted, ignoring cancelled ones', () => {
    expect(
      deliveryStatusFromDropOffs(DeliveryStatus.AWAITING_ITEMS, [
        h(StoreDropOffStatus.ACCEPTED),
        h(StoreDropOffStatus.ACCEPTED),
      ]),
    ).toBe(DeliveryStatus.READY_TO_PACK);
    expect(
      deliveryStatusFromDropOffs(DeliveryStatus.AWAITING_ITEMS, [
        h(StoreDropOffStatus.ACCEPTED),
        h(StoreDropOffStatus.CANCELLED),
      ]),
    ).toBe(DeliveryStatus.READY_TO_PACK);
  });

  it('does not treat a rejected or late drop-off as done', () => {
    for (const status of [
      StoreDropOffStatus.REJECTED,
      StoreDropOffStatus.LATE,
    ]) {
      expect(
        deliveryStatusFromDropOffs(DeliveryStatus.AWAITING_ITEMS, [
          h(StoreDropOffStatus.ACCEPTED),
          h(status),
        ]),
      ).toBe(DeliveryStatus.AWAITING_ITEMS);
    }
  });

  it('is ready to pack at once when nobody owes NUTS House anything (everything came from its own stock)', () => {
    expect(deliveryStatusFromDropOffs(DeliveryStatus.AWAITING_ITEMS, [])).toBe(
      DeliveryStatus.READY_TO_PACK,
    );
  });

  it('is cancelled when nothing counts any more', () => {
    expect(
      deliveryStatusFromDropOffs(DeliveryStatus.AWAITING_ITEMS, [
        h(StoreDropOffStatus.CANCELLED),
      ]),
    ).toBe(DeliveryStatus.CANCELLED);
  });

  it('steps back from ready to pack if a drop-off stops being accepted, but never moves a delivery NUTS House has taken on', () => {
    expect(
      deliveryStatusFromDropOffs(DeliveryStatus.READY_TO_PACK, [
        h(StoreDropOffStatus.ACCEPTED),
        h(StoreDropOffStatus.REJECTED),
      ]),
    ).toBe(DeliveryStatus.AWAITING_ITEMS);
    for (const status of [
      DeliveryStatus.PACKED,
      DeliveryStatus.OUT_FOR_DELIVERY,
      DeliveryStatus.DELIVERED,
    ]) {
      expect(
        deliveryStatusFromDropOffs(status, [h(StoreDropOffStatus.REJECTED)]),
      ).toBe(status);
    }
  });
});

describe('orderStatusForDelivery', () => {
  it('leaves the order alone until the delivery leaves NUTS House', () => {
    for (const status of [
      DeliveryStatus.AWAITING_ITEMS,
      DeliveryStatus.READY_TO_PACK,
      DeliveryStatus.PACKED,
      DeliveryStatus.DISPATCH_REQUESTED,
      DeliveryStatus.RIDER_ASSIGNED,
    ]) {
      expect(orderStatusForDelivery(status)).toBeUndefined();
    }
  });

  it('ships the order when the delivery is on its way and delivers it when it arrives', () => {
    expect(orderStatusForDelivery(DeliveryStatus.OUT_FOR_DELIVERY)).toBe(
      OrderStatus.SHIPPED,
    );
    expect(orderStatusForDelivery(DeliveryStatus.ARRIVING)).toBe(
      OrderStatus.SHIPPED,
    );
    expect(orderStatusForDelivery(DeliveryStatus.DELIVERED)).toBe(
      OrderStatus.DELIVERED,
    );
  });
});

describe('drop-off rules', () => {
  it('lets a vendor hand over only what is outstanding, and NUTS House check in only what was handed over', () => {
    expect(canVendorDropOff(StoreDropOffStatus.AWAITING_DROP_OFF)).toBe(true);
    expect(canVendorDropOff(StoreDropOffStatus.LATE)).toBe(true);
    expect(canVendorDropOff(StoreDropOffStatus.DROPPED_OFF)).toBe(false);
    expect(canVendorDropOff(StoreDropOffStatus.ACCEPTED)).toBe(false);
    expect(canNutsHouseCheckIn(StoreDropOffStatus.DROPPED_OFF)).toBe(true);
    expect(canNutsHouseCheckIn(StoreDropOffStatus.AWAITING_DROP_OFF)).toBe(
      false,
    );
    expect(canNutsHouseCheckIn(StoreDropOffStatus.ACCEPTED)).toBe(false);
  });

  it('marks a drop-off late only once it is past due and still awaiting', () => {
    const due = new Date('2026-12-05T10:00:00Z');
    expect(
      isLate(
        { status: StoreDropOffStatus.AWAITING_DROP_OFF, dueAt: due },
        new Date('2026-12-05T10:00:01Z'),
      ),
    ).toBe(true);
    expect(
      isLate(
        { status: StoreDropOffStatus.AWAITING_DROP_OFF, dueAt: due },
        new Date('2026-12-05T09:59:59Z'),
      ),
    ).toBe(false);
    expect(
      isLate(
        { status: StoreDropOffStatus.DROPPED_OFF, dueAt: due },
        new Date('2026-12-06T10:00:00Z'),
      ),
    ).toBe(false);
  });

  it('gives a vendor 24 hours after payment', () => {
    expect(dropOffDueAt(new Date('2026-12-05T10:00:00Z')).toISOString()).toBe(
      '2026-12-06T10:00:00.000Z',
    );
  });

  it('defines NUTS House steps in order', () => {
    expect(NUTS_HOUSE_DELIVERY_STEPS.pack.from).toEqual([
      DeliveryStatus.READY_TO_PACK,
    ]);
    expect(NUTS_HOUSE_DELIVERY_STEPS.dispatch.from).toEqual([
      DeliveryStatus.PACKED,
    ]);
    expect(NUTS_HOUSE_DELIVERY_STEPS.deliver.to).toBe(DeliveryStatus.DELIVERED);
  });
});

describe('isDeliveryDelayed', () => {
  it('is true while a store is late or NUTS House rejected items', () => {
    for (const status of [
      StoreDropOffStatus.LATE,
      StoreDropOffStatus.REJECTED,
    ]) {
      expect(
        isDeliveryDelayed(DeliveryStatus.AWAITING_ITEMS, [
          { status: StoreDropOffStatus.ACCEPTED },
          { status },
        ]),
      ).toBe(true);
    }
  });

  it('is false when everything is on time, or once NUTS House has taken over', () => {
    expect(
      isDeliveryDelayed(DeliveryStatus.AWAITING_ITEMS, [
        { status: StoreDropOffStatus.AWAITING_DROP_OFF },
        { status: StoreDropOffStatus.DROPPED_OFF },
      ]),
    ).toBe(false);
    expect(
      isDeliveryDelayed(DeliveryStatus.PACKED, [
        { status: StoreDropOffStatus.LATE },
      ]),
    ).toBe(false);
  });
});
