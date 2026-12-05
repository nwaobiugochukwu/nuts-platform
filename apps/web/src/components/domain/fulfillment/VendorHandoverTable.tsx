"use client";

import { vendorFulfillmentService } from "@/api";
import { getApiErrorMessage } from "@/api/core/error";
import type { HandoverDto, HandoverStatus } from "@/api/dto/fulfillment";
import { DataTable, type Column } from "@/components/data/DataTable";
import { ManagementToolbar } from "@/components/data/ManagementToolbar";
import { HandoverStatusBadge } from "@/components/domain/fulfillment/HandoverStatusBadge";
import { dueLabel } from "@/lib/handover-deadline";
import { Button } from "@/components/ui/button";
import { queryKey } from "@/lib/query-key";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PackageCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/** The items a vendor owes the hub: what to bring, by when, and a button to say it is there. */
export function VendorHandoverTable() {
  const [status, setStatus] = useState<HandoverStatus | "">("");
  const qc = useQueryClient();

  const { data, isLoading, isFetching } = useQuery({
    queryKey: [...queryKey.vendor.handover, status],
    staleTime: 30_000,
    placeholderData: (previous) => previous,
    queryFn: async () => (await vendorFulfillmentService.list(status || undefined)).data,
  });

  const handOver = useMutation({
    mutationFn: (id: string) => vendorFulfillmentService.handOver(id),
    onSuccess: () => {
      toast.success("Recorded. The hub will check the items in.");
      void qc.invalidateQueries({ queryKey: queryKey.vendor.handover });
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Could not record the handover")),
  });

  const columns: Column<HandoverDto>[] = [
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
          <HandoverStatusBadge status={row.status} />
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
          {row.status === "AWAITING_HANDOVER" || row.status === "LATE"
            ? dueLabel(row.dueAt)
            : new Date(row.dueAt).toLocaleDateString()}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      render: (row) =>
        row.status === "AWAITING_HANDOVER" || row.status === "LATE" ? (
          <div className="flex justify-end">
            <Button
              size="sm"
              disabled={handOver.isPending}
              onClick={() => handOver.mutate(row.id)}
              className="h-8 rounded-xl px-2.5 text-xs"
            >
              <PackageCheck className="mr-1 h-3.5 w-3.5" />
              Items are at the hub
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
        onFilterChange={(value) => setStatus(value as HandoverStatus | "")}
        filters={[
          { value: "AWAITING_HANDOVER", label: "Awaiting handover" },
          { value: "LATE", label: "Late" },
          { value: "HANDED_OVER", label: "At the hub, to be checked" },
          { value: "ACCEPTED", label: "Accepted" },
          { value: "REJECTED", label: "Rejected" },
        ]}
        onRefresh={() => qc.invalidateQueries({ queryKey: queryKey.vendor.handover })}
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
