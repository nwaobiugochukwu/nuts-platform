"use client";

import type { Column } from "@/components/data/DataTable";
import { RemoteImage } from "@/components/ui/RemoteImage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatPrice } from "@/lib/util";
import { Ban, Layers, Package, PackagePlus, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { productImages, type VendorProduct } from "./vendor-product.model";

export interface ProductColumnActions {
  onEdit: (product: VendorProduct) => void;
  onStock: (product: VendorProduct) => void;
  onToggleActive: (product: VendorProduct) => void;
  onDelete: (product: VendorProduct) => void;
}

export function buildProductColumns({
  onEdit,
  onStock,
  onToggleActive,
  onDelete,
}: ProductColumnActions): Column<VendorProduct>[] {
  return [
  {
    key: "name",
    header: "Product & Information",
    render: (r) => {
      const img = productImages(r)[0];
      return (
        <div className="flex items-center gap-3">
          <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center">
            {img ? (
              <RemoteImage src={img} alt={r.name} className="h-full w-full object-cover" />
            ) : (
              <Package className="h-5 w-5 text-neutral-400" />
            )}
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-semibold text-neutral-900 dark:text-white truncate max-w-[200px] sm:max-w-xs">
              {r.name}
            </span>
            <span className="text-xs font-mono text-neutral-400">
              SKU: {r.sku}
            </span>
          </div>
        </div>
      );
    },
  },
  {
    key: "category",
    header: "Category",
    render: (r) =>
      r.category?.name ? (
        <div className="flex flex-col min-w-0">
          <span className="text-xs font-semibold text-foreground">
            {r.category.name}
          </span>
          {r.category.path && (
            <span className="text-[10px] text-muted-foreground font-mono truncate max-w-[220px]" title={r.category.path.split("/").join(" › ")}>
              {r.category.path.split("/").join(" › ")}
            </span>
          )}
        </div>
      ) : (
        <span className="text-muted-foreground text-sm">—</span>
      ),
  },
  {
    key: "price",
    header: "Price",
    render: (r) => (
      <span className="font-bold text-sm text-foreground">
        {formatPrice(r.price)}
      </span>
    ),
  },
  {
    key: "stock",
    header: "Inventory Stock",
    render: (r) => {
      if (r.hasVariants) {
        return (
          <Badge variant="outline" className="text-xs font-semibold bg-primary/10 text-primary border-primary/20">
            <Layers className="h-3 w-3 mr-1" />
            {r.stock > 0 ? `${r.stock} in variants` : "Variants"}
          </Badge>
        );
      }
      const qty = r.stock ?? 0;
      if (qty === 0) {
        return (
          <Badge variant="destructive" className="text-xs font-semibold">
            Out of stock
          </Badge>
        );
      }
      if (qty <= 5) {
        return (
          <Badge variant="muted" className="text-xs font-semibold text-amber-600 dark:text-amber-400 border-amber-500/30">
            Low: {qty}
          </Badge>
        );
      }
      return (
        <span className="text-sm font-semibold text-foreground">
          {qty} units
        </span>
      );
    },
  },
  {
    key: "isActive",
    header: "Status",
    render: (r) =>
      r.isActive ? (
        <Badge variant="success" className="text-xs font-semibold">
          Active
        </Badge>
      ) : (
        <Badge variant="muted" className="text-xs font-semibold">
          Inactive
        </Badge>
      ),
  },
  {
    key: "createdAt",
    header: "Created",
    render: (r) => (
      <span className="text-sm text-muted-foreground">
        {r.createdAt ? new Date(r.createdAt).toLocaleDateString() : "-"}
      </span>
    ),
  },
  {
    key: "id",
    header: "Actions",
    render: (r) => (
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          title="Edit product"
          onClick={() => onEdit(r)}
          className="h-8 w-8 p-0 rounded-lg"
        >
          <Pencil className="h-3.5 w-3.5" />
        </Button>

        <Button
          variant="ghost"
          size="sm"
          title="Adjust stock quantity"
          onClick={() => onStock(r)}
          className="h-8 w-8 p-0 rounded-lg text-indigo-500 hover:text-indigo-600"
        >
          <PackagePlus className="h-3.5 w-3.5" />
        </Button>

        <Button
          variant="ghost"
          size="sm"
          title={r.isActive ? "Deactivate product" : "Activate product"}
          className={`h-8 w-8 p-0 rounded-lg ${
            r.isActive
              ? "text-amber-500 hover:text-amber-600"
              : "text-emerald-500 hover:text-emerald-600"
          }`}
          onClick={() => onToggleActive(r)}
        >
          {r.isActive ? <Ban className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
        </Button>

        <Button
          variant="ghost"
          size="sm"
          className="h-8 w-8 p-0 rounded-lg text-rose-500 hover:bg-rose-500/10 hover:text-rose-600"
          title="Delete product"
          onClick={() => onDelete(r)}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    ),
  },
  ];
}
