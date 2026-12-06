"use client";

import { adminStockService, vendorStockService } from "@/api";
import type { StockRowDto } from "@/api/dto/inventory";
import { DataTable, type Column } from "@/components/data/DataTable";
import { ManagementToolbar } from "@/components/data/ManagementToolbar";
import { StockHistoryDialog } from "@/components/domain/inventory/StockHistoryDialog";
import { Button } from "@/components/ui/button";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { queryKey } from "@/lib/query-key";
import { stockLabel } from "@/lib/stock-label";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useState } from "react";

const PAGE_SIZE = 25;

/**
 * How much of each product is at NUTS House and how much is still with the store, with the history behind
 * every number. The store sees its own products; NUTS House staff see everyone's.
 */
export function StockTable({ viewer }: { viewer: "vendor" | "admin" }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<StockRowDto | null>(null);
  const debounced = useDebouncedValue(search.trim());
  const qc = useQueryClient();
  const baseKey = viewer === "vendor" ? queryKey.vendor.stock : queryKey.admin.nutsHouse;

  const { data, isLoading, isFetching } = useQuery({
    queryKey: [...baseKey, "stock", debounced, page],
    staleTime: 15_000,
    placeholderData: (previous) => previous,
    queryFn: async () => {
      const params = { page, limit: PAGE_SIZE, ...(debounced ? { search: debounced } : {}) };
      const res = viewer === "vendor" ? await vendorStockService.list(params) : await adminStockService.list(params);
      return res.data;
    },
  });

  const columns: Column<StockRowDto>[] = [
    {
      key: "product",
      header: "Product",
      render: (row) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-semibold text-foreground">{row.name}</span>
          <span className="truncate text-xs text-muted-foreground">
            {row.variantLabel ? `${row.variantLabel} · ` : ""}
            {row.sku}
            {viewer === "admin" ? ` · ${row.vendor.storeName}` : ""}
          </span>
        </div>
      ),
    },
    {
      key: "house",
      header: "At NUTS House",
      render: (row) => <span className="text-sm font-semibold tabular-nums">{row.atNutsHouse}</span>,
    },
    {
      key: "vendor",
      header: viewer === "vendor" ? "With you" : "With the store",
      render: (row) => <span className="text-sm tabular-nums">{row.withVendor}</span>,
    },
    {
      key: "total",
      header: "Total for sale",
      render: (row) => {
        const label = stockLabel({ stock: row.total, lowStock: row.lowStockThreshold });
        return (
          <div className="flex flex-col items-start">
            <span className="text-sm font-semibold tabular-nums">{row.total}</span>
            <span
              className={`text-[11px] ${
                label.kind === "out"
                  ? "text-rose-600 dark:text-rose-400"
                  : label.kind === "few"
                    ? "text-amber-600 dark:text-amber-500"
                    : "text-muted-foreground"
              }`}
            >
              {label.kind === "in" ? "In stock" : label.text}
            </span>
          </div>
        );
      },
    },
    {
      key: "history",
      header: "",
      render: (row) => (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={() => setHistory(row)} className="h-8 rounded-xl px-2.5 text-xs">
            <History className="mr-1 h-3.5 w-3.5" />
            History
          </Button>
        </div>
      ),
    },
  ];

  const totalPages = data ? Math.max(1, Math.ceil(data.totalProducts / PAGE_SIZE)) : 1;

  return (
    <div className="space-y-6">
      <ManagementToolbar
        value={search}
        onChange={(value) => {
          setSearch(value);
          setPage(1);
        }}
        placeholder="Search by product name or SKU..."
        onRefresh={() => qc.invalidateQueries({ queryKey: baseKey })}
        isLoading={isLoading || isFetching}
      />
      <DataTable
        columns={columns}
        data={data?.items ?? []}
        keyField="variantId"
        isLoading={isLoading}
        isFetching={isFetching}
        emptyMessage="No products found."
        pagination={{
          page,
          limit: PAGE_SIZE,
          total: data?.totalProducts ?? 0,
          totalPages,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1,
          onPageChange: setPage,
        }}
      />
      <StockHistoryDialog row={history} viewer={viewer} onClose={() => setHistory(null)} />
    </div>
  );
}
