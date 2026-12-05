import { HandoverStatus, OrderStatus, ParcelStatus } from '@prisma/client';
import {
  canHubCheckIn,
  canVendorHandOver,
  handoverDueAt,
  HUB_PARCEL_STEPS,
  isLate,
  orderStatusForParcel,
  parcelStatusFromHandovers,
} from '../utils/fulfillment-status.util';

const h = (status: HandoverStatus) => ({ status });

describe('parcelStatusFromHandovers', () => {
  it('waits while any handover that counts is not accepted', () => {
    expect(
      parcelStatusFromHandovers(ParcelStatus.AWAITING_ITEMS, [
        h(HandoverStatus.ACCEPTED),
        h(HandoverStatus.AWAITING_HANDOVER),
      ]),
    ).toBe(ParcelStatus.AWAITING_ITEMS);
    expect(
      parcelStatusFromHandovers(ParcelStatus.AWAITING_ITEMS, [
        h(HandoverStatus.ACCEPTED),
        h(HandoverStatus.HANDED_OVER),
      ]),
    ).toBe(ParcelStatus.AWAITING_ITEMS);
  });

  it('is ready to pack once every counting handover is accepted, ignoring cancelled ones', () => {
    expect(
      parcelStatusFromHandovers(ParcelStatus.AWAITING_ITEMS, [
        h(HandoverStatus.ACCEPTED),
        h(HandoverStatus.ACCEPTED),
      ]),
    ).toBe(ParcelStatus.READY_TO_PACK);
    expect(
      parcelStatusFromHandovers(ParcelStatus.AWAITING_ITEMS, [
        h(HandoverStatus.ACCEPTED),
        h(HandoverStatus.CANCELLED),
      ]),
    ).toBe(ParcelStatus.READY_TO_PACK);
  });

  it('does not treat a rejected or late handover as done', () => {
    for (const status of [HandoverStatus.REJECTED, HandoverStatus.LATE]) {
      expect(
        parcelStatusFromHandovers(ParcelStatus.AWAITING_ITEMS, [
          h(HandoverStatus.ACCEPTED),
          h(status),
        ]),
      ).toBe(ParcelStatus.AWAITING_ITEMS);
    }
  });

  it('is cancelled when nothing counts any more', () => {
    expect(
      parcelStatusFromHandovers(ParcelStatus.AWAITING_ITEMS, [
        h(HandoverStatus.CANCELLED),
      ]),
    ).toBe(ParcelStatus.CANCELLED);
  });

  it('steps back from ready to pack if a handover stops being accepted, but never moves a parcel the hub has taken on', () => {
    expect(
      parcelStatusFromHandovers(ParcelStatus.READY_TO_PACK, [
        h(HandoverStatus.ACCEPTED),
        h(HandoverStatus.REJECTED),
      ]),
    ).toBe(ParcelStatus.AWAITING_ITEMS);
    for (const status of [
      ParcelStatus.PACKED,
      ParcelStatus.OUT_FOR_DELIVERY,
      ParcelStatus.DELIVERED,
    ]) {
      expect(
        parcelStatusFromHandovers(status, [h(HandoverStatus.REJECTED)]),
      ).toBe(status);
    }
  });
});

describe('orderStatusForParcel', () => {
  it('leaves the order alone until the parcel leaves the hub', () => {
    for (const status of [
      ParcelStatus.AWAITING_ITEMS,
      ParcelStatus.READY_TO_PACK,
      ParcelStatus.PACKED,
      ParcelStatus.DISPATCH_REQUESTED,
      ParcelStatus.RIDER_ASSIGNED,
    ]) {
      expect(orderStatusForParcel(status)).toBeUndefined();
    }
  });

  it('ships the order when the parcel is on its way and delivers it when it arrives', () => {
    expect(orderStatusForParcel(ParcelStatus.OUT_FOR_DELIVERY)).toBe(
      OrderStatus.SHIPPED,
    );
    expect(orderStatusForParcel(ParcelStatus.ARRIVING)).toBe(
      OrderStatus.SHIPPED,
    );
    expect(orderStatusForParcel(ParcelStatus.DELIVERED)).toBe(
      OrderStatus.DELIVERED,
    );
  });
});

describe('handover rules', () => {
  it('lets a vendor hand over only what is outstanding, and the hub check in only what was handed over', () => {
    expect(canVendorHandOver(HandoverStatus.AWAITING_HANDOVER)).toBe(true);
    expect(canVendorHandOver(HandoverStatus.LATE)).toBe(true);
    expect(canVendorHandOver(HandoverStatus.HANDED_OVER)).toBe(false);
    expect(canVendorHandOver(HandoverStatus.ACCEPTED)).toBe(false);
    expect(canHubCheckIn(HandoverStatus.HANDED_OVER)).toBe(true);
    expect(canHubCheckIn(HandoverStatus.AWAITING_HANDOVER)).toBe(false);
    expect(canHubCheckIn(HandoverStatus.ACCEPTED)).toBe(false);
  });

  it('marks a handover late only once it is past due and still awaiting', () => {
    const due = new Date('2026-12-05T10:00:00Z');
    expect(
      isLate(
        { status: HandoverStatus.AWAITING_HANDOVER, dueAt: due },
        new Date('2026-12-05T10:00:01Z'),
      ),
    ).toBe(true);
    expect(
      isLate(
        { status: HandoverStatus.AWAITING_HANDOVER, dueAt: due },
        new Date('2026-12-05T09:59:59Z'),
      ),
    ).toBe(false);
    expect(
      isLate(
        { status: HandoverStatus.HANDED_OVER, dueAt: due },
        new Date('2026-12-06T10:00:00Z'),
      ),
    ).toBe(false);
  });

  it('gives a vendor 24 hours after payment', () => {
    expect(handoverDueAt(new Date('2026-12-05T10:00:00Z')).toISOString()).toBe(
      '2026-12-06T10:00:00.000Z',
    );
  });

  it('defines the hub steps in order', () => {
    expect(HUB_PARCEL_STEPS.pack.from).toEqual([ParcelStatus.READY_TO_PACK]);
    expect(HUB_PARCEL_STEPS.dispatch.from).toEqual([ParcelStatus.PACKED]);
    expect(HUB_PARCEL_STEPS.deliver.to).toBe(ParcelStatus.DELIVERED);
  });
});
