export type StoreDropOffStatus =
  | "AWAITING_DROP_OFF"
  | "DROPPED_OFF"
  | "ACCEPTED"
  | "REJECTED"
  | "LATE"
  | "CANCELLED";

export type DeliveryStatus =
  | "AWAITING_ITEMS"
  | "READY_TO_PACK"
  | "PACKED"
  | "DISPATCH_REQUESTED"
  | "RIDER_ASSIGNED"
  | "OUT_FOR_DELIVERY"
  | "ARRIVING"
  | "DELIVERED"
  | "DELIVERY_FAILED"
  | "RETURNED_TO_NUTS_HOUSE"
  | "CANCELLED";

/** One vendor's part of a delivery: what they owe NUTS House. */
export interface DropOffDto {
  id: string;
  status: StoreDropOffStatus;
  dueAt: string;
  droppedOffAt: string | null;
  checkedInAt: string | null;
  note: string | null;
  vendor: { id: string; storeName: string };
  deliveryId: string;
  deliveryStatus: DeliveryStatus;
  orderId: string;
  orderNumber: string;
  items: { name: string; quantity: number }[];
}

export interface NutsHouseDeliveryDto {
  id: string;
  status: DeliveryStatus;
  packedAt: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  orderId: string;
  orderNumber: string;
  shippingAddress: string | null;
  vendors: string[];
}

export type NutsHouseDeliveryStage = "READY_TO_PACK" | "PACKED" | "OUT_FOR_DELIVERY";

/** What the customer sees of their order's delivery. */
export interface OrderDeliveryDto {
  status: DeliveryStatus;
  packedAt: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  /** True when the delivery is taking longer than expected. The reason is never sent to customers. */
  delayed: boolean;
}
