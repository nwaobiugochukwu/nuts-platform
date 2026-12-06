import { adminApi, userApi, vendorApi } from "@/api/core/client";
import type {
  DropOffDto,
  StoreDropOffStatus,
  NutsHouseDeliveryDto,
  NutsHouseDeliveryStage,
  OrderDeliveryDto,
} from "@/api/dto/fulfillment";

/** What a vendor owes NUTS House. */
export const vendorFulfillmentService = {
  list(status?: StoreDropOffStatus) {
    return vendorApi.get<DropOffDto[]>("/vendors/fulfillment/drop-offs", {
      params: status ? { status } : undefined,
    });
  },
  markDroppedOff(id: string) {
    return vendorApi.post<DropOffDto>(`/vendors/fulfillment/drop-offs/${id}/drop-off`);
  },
};

/** NUTS House console. */
export const adminFulfillmentService = {
  inbound(status?: StoreDropOffStatus) {
    return adminApi.get<DropOffDto[]>("/admin/fulfillment/inbound", {
      params: status ? { status } : undefined,
    });
  },
  checkIn(id: string, result: "ACCEPTED" | "REJECTED", note?: string) {
    return adminApi.post<DropOffDto>(`/admin/fulfillment/drop-offs/${id}/check-in`, {
      result,
      ...(note ? { note } : {}),
    });
  },
  deliveries(status: NutsHouseDeliveryStage) {
    return adminApi.get<NutsHouseDeliveryDto[]>("/admin/fulfillment/deliveries", { params: { status } });
  },
  pack(id: string) {
    return adminApi.post<{ id: string; status: string }>(`/admin/fulfillment/deliveries/${id}/pack`);
  },
  dispatch(id: string) {
    return adminApi.post<{ id: string; status: string }>(`/admin/fulfillment/deliveries/${id}/dispatch`);
  },
  deliver(id: string) {
    return adminApi.post<{ id: string; status: string }>(`/admin/fulfillment/deliveries/${id}/deliver`);
  },
};

export const orderDeliveryService = {
  get(orderId: string) {
    return userApi.get<OrderDeliveryDto>(`/orders/${orderId}/delivery`);
  },
};
