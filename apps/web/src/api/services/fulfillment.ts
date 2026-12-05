import { adminApi, userApi, vendorApi } from "@/api/core/client";
import type {
  HandoverDto,
  HandoverStatus,
  HubParcelDto,
  HubParcelStage,
  OrderParcelDto,
} from "@/api/dto/fulfillment";

/** What a vendor owes the hub. */
export const vendorFulfillmentService = {
  list(status?: HandoverStatus) {
    return vendorApi.get<HandoverDto[]>("/vendors/fulfillment/handovers", {
      params: status ? { status } : undefined,
    });
  },
  handOver(id: string) {
    return vendorApi.post<HandoverDto>(`/vendors/fulfillment/handovers/${id}/hand-over`);
  },
};

/** The hub console. */
export const adminFulfillmentService = {
  inbound(status?: HandoverStatus) {
    return adminApi.get<HandoverDto[]>("/admin/fulfillment/inbound", {
      params: status ? { status } : undefined,
    });
  },
  checkIn(id: string, result: "ACCEPTED" | "REJECTED", note?: string) {
    return adminApi.post<HandoverDto>(`/admin/fulfillment/handovers/${id}/check-in`, {
      result,
      ...(note ? { note } : {}),
    });
  },
  parcels(status: HubParcelStage) {
    return adminApi.get<HubParcelDto[]>("/admin/fulfillment/parcels", { params: { status } });
  },
  pack(id: string) {
    return adminApi.post<{ id: string; status: string }>(`/admin/fulfillment/parcels/${id}/pack`);
  },
  dispatch(id: string) {
    return adminApi.post<{ id: string; status: string }>(`/admin/fulfillment/parcels/${id}/dispatch`);
  },
  deliver(id: string) {
    return adminApi.post<{ id: string; status: string }>(`/admin/fulfillment/parcels/${id}/deliver`);
  },
};

export const orderParcelService = {
  get(orderId: string) {
    return userApi.get<OrderParcelDto>(`/orders/${orderId}/parcel`);
  },
};
