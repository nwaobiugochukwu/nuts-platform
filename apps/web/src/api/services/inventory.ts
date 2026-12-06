import { adminApi, vendorApi } from "@/api/core/client";
import type { StockHistoryLineDto, StockListDto } from "@/api/dto/inventory";

interface ListParams {
  search?: string;
  page?: number;
  limit?: number;
}
interface HistoryParams {
  productId: string;
  variantId?: string | null;
  limit?: number;
}

const historyParams = ({ variantId, ...rest }: HistoryParams) => ({
  ...rest,
  ...(variantId ? { variantId } : {}),
});

/** A vendor's own stock. */
export const vendorStockService = {
  list(params: ListParams = {}) {
    return vendorApi.get<StockListDto>("/vendors/stock", { params });
  },
  history(params: HistoryParams) {
    return vendorApi.get<StockHistoryLineDto[]>("/vendors/stock/history", {
      params: historyParams(params),
    });
  },
};

/** Everyone's stock, as NUTS House sees it. */
export const adminStockService = {
  list(params: ListParams = {}) {
    return adminApi.get<StockListDto>("/admin/stock", { params });
  },
  history(params: HistoryParams) {
    return adminApi.get<StockHistoryLineDto[]>("/admin/stock/history", {
      params: historyParams(params),
    });
  },
};
