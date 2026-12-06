"use client";

import { vendorFulfillmentService } from "@/api";
import { getApiErrorMessage } from "@/api/core/error";
import type { DropOffDto, StoreDropOffStatus } from "@/api/dto/fulfillment";
import { DataTable, type Column } from "@/components/data/DataTable";
import { ManagementToolbar } from "@/components/data/ManagementToolbar";
import { DropOffStatusBadge } from "@/components/domain/fulfillment/DropOffStatusBadge";
import { dueLabel } from "@/lib/drop-off-deadline";
import { Button } from "@/components/ui/button";
import { queryKey } from "@/lib/query-key";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PackageCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/** The items a vendor owes NUTS House: what to bring, by when, and a button to say it is there. */
export function VendorDropOffTable() {
  const [status, setStatus] = useState<StoreDropOffStatus | "">("");
  const qc = useQueryClient();

  const { data, isLoading, isFetching } = useQuery({
    queryKey: [...queryKey.vendor.dropOff, status],
    staleTime: 30_000,
    placeholderData: (previous) => previous,
    queryFn: async () => (await vendorFulfillmentService.list(status || undefined)).data,
  });

  const markDroppedOff = useMutation({
    mutationFn: (id: string) => vendorFulfillmentService.markDroppedOff(id),
    onSuccess: () => {
      toast.success("Recorded. NUTS House will check the items in.");
      void qc.invalidateQueries({ queryKey: queryKey.vendor.dropOff });
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Could not record the drop-off")),
  });

  const columns: Column<DropOffDto>[] = [
    {
      key: "order",
      header: "Order",
      render: (row) => <span className="font-mono text-xs font-semibold">#{row.orderNumber}</span>,
    },
    {
      key: "items",
      header: "What to bring",
      render: (row) => (
        <ul className="space-y-0.5 text-xs">
          {row.items.map((item, index) => (
            <li key={index}>
              {item.quantity} × {item.name}
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <div className="flex flex-col items-start gap-1">
          <DropOffStatusBadge status={row.status} />
          {row.status === "REJECTED" && row.note && (
            <span className="text-[11px] text-muted-foreground">{row.note}</span>
          )}
        </div>
      ),
    },
    {
      key: "due",
      header: "Deadline",
      render: (row) => (
        <span className="text-xs text-muted-foreground">
          {row.status === "AWAITING_DROP_OFF" || row.status === "LATE"
            ? dueLabel(row.dueAt)
            : new Date(row.dueAt).toLocaleDateString()}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      render: (row) =>
        row.status === "AWAITING_DROP_OFF" || row.status === "LATE" ? (
          <div className="flex justify-end">
            <Button
              size="sm"
              disabled={markDroppedOff.isPending}
              onClick={() => markDroppedOff.mutate(row.id)}
              className="h-8 rounded-xl px-2.5 text-xs"
            >
              <PackageCheck className="mr-1 h-3.5 w-3.5" />
              Items are at NUTS House
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="space-y-6">
      <ManagementToolbar
        value=""
        onChange={() => undefined}
        placeholder=""
        hideSearch
        filterValue={status}
        onFilterChange={(value) => setStatus(value as StoreDropOffStatus | "")}
        filters={[
          { value: "AWAITING_DROP_OFF", label: "Awaiting drop-off" },
          { value: "LATE", label: "Late" },
          { value: "DROPPED_OFF", label: "At NUTS House, to be checked" },
          { value: "ACCEPTED", label: "Accepted" },
          { value: "REJECTED", label: "Rejected" },
        ]}
        onRefresh={() => qc.invalidateQueries({ queryKey: queryKey.vendor.dropOff })}
        isLoading={isLoading || isFetching}
      />
      <DataTable
        columns={columns}
        data={data ?? []}
        isLoading={isLoading}
        isFetching={isFetching}
        emptyMessage="Nothing is waiting for you to hand over."
      />
    </div>
  );
}
