export type HandoverStatus =
  | "AWAITING_HANDOVER"
  | "HANDED_OVER"
  | "ACCEPTED"
  | "REJECTED"
  | "LATE"
  | "CANCELLED";

export type ParcelStatus =
  | "AWAITING_ITEMS"
  | "READY_TO_PACK"
  | "PACKED"
  | "DISPATCH_REQUESTED"
  | "RIDER_ASSIGNED"
  | "OUT_FOR_DELIVERY"
  | "ARRIVING"
  | "DELIVERED"
  | "DELIVERY_FAILED"
  | "RETURNED_TO_HUB"
  | "CANCELLED";

/** One vendor's part of a parcel: what they owe the hub. */
export interface HandoverDto {
  id: string;
  status: HandoverStatus;
  dueAt: string;
  handedOverAt: string | null;
  checkedInAt: string | null;
  note: string | null;
  vendor: { id: string; storeName: string };
  parcelId: string;
  parcelStatus: ParcelStatus;
  orderId: string;
  orderNumber: string;
  items: { name: string; quantity: number }[];
}

export interface HubParcelDto {
  id: string;
  status: ParcelStatus;
  packedAt: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  orderId: string;
  orderNumber: string;
  shippingAddress: string | null;
  vendors: string[];
}

export type HubParcelStage = "READY_TO_PACK" | "PACKED" | "OUT_FOR_DELIVERY";

/** What the customer sees of their order's parcel. */
export interface OrderParcelDto {
  status: ParcelStatus;
  packedAt: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  vendors: {
    storeName: string;
    status: HandoverStatus;
    dueAt: string;
    atHubAt: string | null;
  }[];
}
