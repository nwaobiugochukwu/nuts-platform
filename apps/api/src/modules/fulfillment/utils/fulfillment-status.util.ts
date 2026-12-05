import { HandoverStatus, OrderStatus, ParcelStatus } from '@prisma/client';

/**
 * The rules that connect handovers, the parcel and the order. They are plain functions so every
 * combination can be tested; the service only applies what they say.
 *
 * - A handover is one vendor's part of a parcel. It starts `AWAITING_HANDOVER`; the vendor marks it
 *   `HANDED_OVER` when the items reach the hub; the hub then `ACCEPTED` or `REJECTED` them. `LATE` is a
 *   handover past its due time; `CANCELLED` is one that no longer counts (its items were cancelled).
 * - The parcel is `AWAITING_ITEMS` until every handover that still counts is accepted, then
 *   `READY_TO_PACK`. Packing, dispatch and delivery are steps the hub takes after that.
 * - The order stays on its existing statuses. Payment moves it to `PROCESSING`; it stays there until
 *   the parcel leaves the hub (`SHIPPED`) and arrives (`DELIVERED`).
 */

/** Handover states in which the vendor still owes the hub something. */
const OUTSTANDING: ReadonlySet<HandoverStatus> = new Set([
  HandoverStatus.AWAITING_HANDOVER,
  HandoverStatus.LATE,
]);

/** Where the parcel is once the hub has accepted everything, or is still waiting for something. */
export function parcelStatusFromHandovers(
  current: ParcelStatus,
  handovers: readonly { status: HandoverStatus }[],
): ParcelStatus {
  // Past the hub's own steps the handovers no longer decide anything.
  if (
    current !== ParcelStatus.AWAITING_ITEMS &&
    current !== ParcelStatus.READY_TO_PACK
  ) {
    return current;
  }
  const counting = handovers.filter(
    (h) => h.status !== HandoverStatus.CANCELLED,
  );
  if (counting.length === 0) return ParcelStatus.CANCELLED;
  return counting.every((h) => h.status === HandoverStatus.ACCEPTED)
    ? ParcelStatus.READY_TO_PACK
    : ParcelStatus.AWAITING_ITEMS;
}

/** The order status a parcel status stands for; undefined means "leave the order as it is". */
export function orderStatusForParcel(
  parcel: ParcelStatus,
): OrderStatus | undefined {
  switch (parcel) {
    case ParcelStatus.OUT_FOR_DELIVERY:
    case ParcelStatus.ARRIVING:
      return OrderStatus.SHIPPED;
    case ParcelStatus.DELIVERED:
      return OrderStatus.DELIVERED;
    default:
      return undefined;
  }
}

/** The steps the hub can take on a parcel, and the status each needs and leads to. */
export const HUB_PARCEL_STEPS = {
  pack: { from: [ParcelStatus.READY_TO_PACK], to: ParcelStatus.PACKED },
  dispatch: {
    from: [ParcelStatus.PACKED],
    to: ParcelStatus.OUT_FOR_DELIVERY,
  },
  deliver: {
    from: [ParcelStatus.OUT_FOR_DELIVERY, ParcelStatus.ARRIVING],
    to: ParcelStatus.DELIVERED,
  },
} as const satisfies Record<
  string,
  { from: readonly ParcelStatus[]; to: ParcelStatus }
>;

export type HubParcelStep = keyof typeof HUB_PARCEL_STEPS;

/** Handover transitions: who may do what from which state. */
export function canVendorHandOver(status: HandoverStatus): boolean {
  return OUTSTANDING.has(status);
}

export function canHubCheckIn(status: HandoverStatus): boolean {
  return status === HandoverStatus.HANDED_OVER;
}

/** A handover past its due time that has not been handed over is late. */
export function isLate(
  handover: { status: HandoverStatus; dueAt: Date },
  now: Date,
): boolean {
  return (
    handover.status === HandoverStatus.AWAITING_HANDOVER &&
    handover.dueAt.getTime() < now.getTime()
  );
}

/** How long a vendor has to bring their items to the hub after payment. */
export const HANDOVER_SLA_HOURS = 24;

export function handoverDueAt(paidAt: Date): Date {
  return new Date(paidAt.getTime() + HANDOVER_SLA_HOURS * 60 * 60 * 1000);
}
