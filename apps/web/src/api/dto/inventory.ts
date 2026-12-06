/** One sellable thing: a product without variants, or one variant of a product that has them. */
export interface StockRowDto {
  productId: string;
  variantId: string | null;
  name: string;
  variantLabel: string | null;
  sku: string;
  vendor: { id: string; storeName: string };
  /** What a customer can buy: both pools together. */
  total: number;
  /** The part counted at NUTS House. */
  atNutsHouse: number;
  /** The part still with the vendor. */
  withVendor: number;
  lowStockThreshold: number;
  isActive: boolean;
}

export interface StockListDto {
  items: StockRowDto[];
  page: number;
  limit: number;
  /** Products matching, not rows: a product with variants is several rows. */
  totalProducts: number;
}

export type StockPool = "NUTS_HOUSE" | "VENDOR";

export interface StockHistoryLineDto {
  id: string;
  createdAt: string;
  reason: string;
  pool: StockPool;
  /** Positive added stock; negative took it away. */
  adjustment: number;
  /** The total (both pools) before and after this line. */
  oldStock: number;
  newStock: number;
  orderNumber: string | null;
  actorType: string | null;
  note: string;
}
