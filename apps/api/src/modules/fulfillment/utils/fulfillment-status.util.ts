import {
  StoreDropOffStatus,
  OrderStatus,
  DeliveryStatus,
} from '@prisma/client';

/**
 * The rules that connect drop-offs, the delivery and the order. They are plain functions so every
 * combination can be tested; the service only applies what they say.
 *
 * - A drop-off is one vendor's part of a delivery. It starts `AWAITING_DROP_OFF`; the vendor marks it
 *   `DROPPED_OFF` when the items reach NUTS House; NUTS House then `ACCEPTED` or `REJECTED` them. `LATE` is a
 *   drop-off past its due time; `CANCELLED` is one that no longer counts (its items were cancelled).
 * - The delivery is `AWAITING_ITEMS` until every drop-off that still counts is accepted, then
 *   `READY_TO_PACK`. Packing, dispatch and delivery are steps NUTS House takes after that.
 * - The order stays on its existing statuses. Payment moves it to `PROCESSING`; it stays there until
 *   the delivery leaves NUTS House (`SHIPPED`) and arrives (`DELIVERED`).
 */

/** Drop-off states in which the vendor still owes NUTS House something. */
const OUTSTANDING: ReadonlySet<StoreDropOffStatus> = new Set([
  StoreDropOffStatus.AWAITING_DROP_OFF,
  StoreDropOffStatus.LATE,
]);

/** Where the delivery is once NUTS House has accepted everything, or is still waiting for something. */
export function deliveryStatusFromDropOffs(
  current: DeliveryStatus,
  dropOffs: readonly { status: StoreDropOffStatus }[],
): DeliveryStatus {
  // Past NUTS House's own steps the drop-offs no longer decide anything.
  if (
    current !== DeliveryStatus.AWAITING_ITEMS &&
    current !== DeliveryStatus.READY_TO_PACK
  ) {
    return current;
  }
  // Nobody owes NUTS House anything (everything came from its own stock): ready to pack.
  if (dropOffs.length === 0) return DeliveryStatus.READY_TO_PACK;
  const counting = dropOffs.filter(
    (h) => h.status !== StoreDropOffStatus.CANCELLED,
  );
  if (counting.length === 0) return DeliveryStatus.CANCELLED;
  return counting.every((h) => h.status === StoreDropOffStatus.ACCEPTED)
    ? DeliveryStatus.READY_TO_PACK
    : DeliveryStatus.AWAITING_ITEMS;
}

/** The order status a delivery status stands for; undefined means "leave the order as it is". */
export function orderStatusForDelivery(
  delivery: DeliveryStatus,
): OrderStatus | undefined {
  switch (delivery) {
    case DeliveryStatus.OUT_FOR_DELIVERY:
    case DeliveryStatus.ARRIVING:
      return OrderStatus.SHIPPED;
    case DeliveryStatus.DELIVERED:
      return OrderStatus.DELIVERED;
    default:
      return undefined;
  }
}

/** The steps NUTS House can take on a delivery, and the status each needs and leads to. */
export const NUTS_HOUSE_DELIVERY_STEPS = {
  pack: { from: [DeliveryStatus.READY_TO_PACK], to: DeliveryStatus.PACKED },
  dispatch: {
    from: [DeliveryStatus.PACKED],
    to: DeliveryStatus.OUT_FOR_DELIVERY,
  },
  deliver: {
    from: [DeliveryStatus.OUT_FOR_DELIVERY, DeliveryStatus.ARRIVING],
    to: DeliveryStatus.DELIVERED,
  },
} as const satisfies Record<
  string,
  { from: readonly DeliveryStatus[]; to: DeliveryStatus }
>;

export type NutsHouseDeliveryStep = keyof typeof NUTS_HOUSE_DELIVERY_STEPS;

/** Drop-off transitions: who may do what from which state. */
export function canVendorDropOff(status: StoreDropOffStatus): boolean {
  return OUTSTANDING.has(status);
}

export function canNutsHouseCheckIn(status: StoreDropOffStatus): boolean {
  return status === StoreDropOffStatus.DROPPED_OFF;
}

/** A drop-off past its due time that has not been handed over is late. */
export function isLate(
  dropOff: { status: StoreDropOffStatus; dueAt: Date },
  now: Date,
): boolean {
  return (
    dropOff.status === StoreDropOffStatus.AWAITING_DROP_OFF &&
    dropOff.dueAt.getTime() < now.getTime()
  );
}

/**
 * Whether the customer should be told the delivery is taking longer than expected: a store has not
 * brought its items in time, or NUTS House rejected some. The customer is never told which store or why.
 */
export function isDeliveryDelayed(
  status: DeliveryStatus,
  dropOffs: readonly { status: StoreDropOffStatus }[],
): boolean {
  if (status !== DeliveryStatus.AWAITING_ITEMS) return false;
  return dropOffs.some(
    (d) =>
      d.status === StoreDropOffStatus.LATE ||
      d.status === StoreDropOffStatus.REJECTED,
  );
}

/** How long a vendor has to bring their items to NUTS House after payment. */
export const DROP_OFF_SLA_HOURS = 24;

export function dropOffDueAt(paidAt: Date): Date {
  return new Date(paidAt.getTime() + DROP_OFF_SLA_HOURS * 60 * 60 * 1000);
}
