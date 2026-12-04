"use client";

import type { Column } from "@/components/data/DataTable";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatPrice } from "@/lib/util";
import { Ban, Check, Copy, Pencil, RotateCcw, Tag, Trash2 } from "lucide-react";
import type { VendorDiscount } from "./vendor-discount.model";

export interface DiscountColumnActions {
  copiedCode: string | null;
  onCopy: (code: string) => void;
  onEdit: (discount: VendorDiscount) => void;
  onDeactivate: (discount: VendorDiscount) => void;
  onReactivate: (discount: VendorDiscount) => void;
  onDelete: (discount: VendorDiscount) => void;
}

export function buildDiscountColumns({
  copiedCode,
  onCopy,
  onEdit,
  onDeactivate,
  onReactivate,
  onDelete,
}: DiscountColumnActions): Column<VendorDiscount>[] {
  return [
  {
    key: "code",
    header: "Coupon Code",
    className: "min-w-[160px]",
    render: (r) => (
      <div className="flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 shrink-0">
          <Tag className="h-4 w-4" />
        </div>
        <div className="flex items-center gap-1.5 min-w-0">
          {r.autoApply ? (
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-semibold text-neutral-900 dark:text-white">
                {r.description || "Automatic offer"}
              </span>
              <span className="w-fit rounded-full bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-700 dark:text-sky-300">
                Automatic{r.minQuantity ? ` · ${r.minQuantity}+ items` : ""}
              </span>
            </span>
          ) : (
          <span className="font-mono font-bold text-sm tracking-wider text-neutral-900 dark:text-white truncate">
            {r.code}
          </span>
          )}
          {!r.autoApply && (
          <button
            type="button"
            onClick={() => onCopy(r.code)}
            className="p-1 text-neutral-400 hover:text-foreground transition-colors shrink-0"
            title="Copy coupon code"
          >
            {copiedCode === r.code ? (
              <Check className="h-3 w-3 text-emerald-500" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
          </button>
          )}
        </div>
      </div>
    ),
  },
  {
    key: "scope",
    header: "Applies To",
    className: "min-w-[140px]",
    render: (r) => {
      const count = r.applicableProductIds?.length ?? 0;
      if (count === 0) {
        return (
          <span className="text-xs text-muted-foreground font-medium">
            All store products
          </span>
        );
      }
      return (
        <Badge
          variant="outline"
          className="text-xs font-semibold bg-primary/10 text-primary border-primary/20"
        >
          {count} {count === 1 ? "Product" : "Products"}
        </Badge>
      );
    },
  },
  {
    key: "type",
    header: "Calculation",
    className: "min-w-[130px]",
    render: (r) => (
      <Badge variant="outline" className="text-xs font-medium whitespace-nowrap">
        {r.type === "PERCENTAGE" ? "Percentage Off" : "Fixed Discount"}
      </Badge>
    ),
  },
  {
    key: "value",
    header: "Discount Value",
    className: "min-w-[110px]",
    render: (r) => (
      <span className="font-semibold text-sm text-neutral-900 dark:text-white whitespace-nowrap">
        {r.type === "PERCENTAGE" ? `${r.value}% Off` : formatPrice(r.value)}
      </span>
    ),
  },
  {
    key: "usedCount",
    header: "Redemptions",
    className: "min-w-[110px]",
    render: (r) => (
      <span className="text-xs text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
        {r.usageCount ?? 0} {r.usageLimit ? `/ ${r.usageLimit}` : "uses"}
      </span>
    ),
  },
  {
    key: "isActive",
    header: "Status",
    className: "min-w-[90px]",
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
    key: "expiresAt",
    header: "Expires",
    className: "min-w-[120px]",
    render: (r) => (
      <span className="text-xs text-neutral-400 whitespace-nowrap">
        {r.expiresAt ? new Date(r.expiresAt).toLocaleDateString() : "Never"}
      </span>
    ),
  },
  {
    key: "actions",
    header: "Actions",
    className: "min-w-[110px] text-right",
    headerClassName: "text-right",
    render: (r) => (
      <div className="flex items-center justify-end gap-1">
        <Button
          variant="ghost"
          size="sm"
          title="Edit discount code"
          onClick={() => onEdit(r)}
          className="h-8 w-8 p-0 rounded-lg"
        >
          <Pencil className="h-3.5 w-3.5" />
        </Button>

        {r.isActive ? (
          <Button
            variant="ghost"
            size="sm"
            title="Deactivate coupon"
            className="h-8 w-8 p-0 rounded-lg text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/30"
            onClick={() => onDeactivate(r)}
          >
            <Ban className="h-3.5 w-3.5" />
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            title="Reactivate coupon"
            className="h-8 w-8 p-0 rounded-lg text-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
            onClick={() => onReactivate(r)}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </Button>
        )}

        <Button
          variant="ghost"
          size="sm"
          title="Delete coupon"
          className="h-8 w-8 p-0 rounded-lg text-rose-500 hover:bg-rose-500/10 hover:text-rose-600"
          onClick={() => onDelete(r)}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    ),
  },
  ];
}
