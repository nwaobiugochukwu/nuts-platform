"use client";

import { adminStockService, vendorStockService } from "@/api";
import type { StockHistoryLineDto, StockRowDto } from "@/api/dto/inventory";
import { Dialog, DialogContent, DialogHeader } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { signed, stockPoolLabel, stockReasonLabel } from "@/lib/stock-reasons";
import { formatDateTime } from "@/lib/util";
import { useQuery } from "@tanstack/react-query";

interface Props {
  row: StockRowDto | null;
  viewer: "vendor" | "admin";
  onClose: () => void;
}

/** Every change to one product's (or variant's) stock, newest first, with the reason and who made it. */
export function StockHistoryDialog({ row, viewer, onClose }: Props) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["stock", viewer, "history", row?.productId, row?.variantId ?? null],
    enabled: Boolean(row),
    staleTime: 15_000,
    queryFn: async () => {
      const params = { productId: row!.productId, variantId: row!.variantId, limit: 100 };
      const res = viewer === "vendor" ? await vendorStockService.history(params) : await adminStockService.history(params);
      return res.data as StockHistoryLineDto[];
    },
  });

  return (
    <Dialog open={Boolean(row)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto rounded-3xl p-6 sm:p-8 [scrollbar-width:thin]">
        <DialogHeader className="border-b border-border pb-4">
          <h2 className="text-lg font-semibold text-foreground">Stock history</h2>
          {row && (
            <p className="text-sm text-muted-foreground">
              {row.name}
              {row.variantLabel ? ` · ${row.variantLabel}` : ""}
            </p>
          )}
        </DialogHeader>

        {isLoading && (
          <div className="mt-4 space-y-2" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        )}
        {isError && <p className="mt-4 text-sm text-destructive">The history could not be loaded.</p>}
        {data && data.length === 0 && <p className="mt-4 text-sm text-muted-foreground">No changes recorded yet.</p>}

        {data && data.length > 0 && (
          <ol className="mt-4 divide-y divide-border">
            {data.map((line) => (
              <li key={line.id} className="flex items-start justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{stockReasonLabel(line.reason)}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {stockPoolLabel(line.pool, viewer)}
                    {line.orderNumber ? ` · order #${line.orderNumber}` : ""}
                    {line.actorType ? ` · by ${line.actorType}` : ""}
                  </p>
                  {line.note && line.note !== stockReasonLabel(line.reason) && (
                    <p className="mt-0.5 text-xs text-muted-foreground">{line.note}</p>
                  )}
                  <p className="mt-0.5 text-[11px] text-muted-foreground/80">{formatDateTime(line.createdAt)}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p
                    className={`text-sm font-semibold ${
                      line.adjustment > 0 ? "text-emerald-600 dark:text-emerald-500" : "text-foreground"
                    }`}
                  >
                    {signed(line.adjustment)}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {line.oldStock} → {line.newStock}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
