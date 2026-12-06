"use client";

import { StockTable } from "@/components/domain/inventory/StockTable";
import { adminFulfillmentService } from "@/api";
import { getApiErrorMessage } from "@/api/core/error";
import type { DropOffDto, NutsHouseDeliveryDto, NutsHouseDeliveryStage } from "@/api/dto/fulfillment";
import { DataTable, type Column } from "@/components/data/DataTable";
import { DropOffStatusBadge } from "@/components/domain/fulfillment/DropOffStatusBadge";
import { dueLabel } from "@/lib/drop-off-deadline";
import { Button } from "@/components/ui/button";
import { queryKey } from "@/lib/query-key";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

type Tab = "inbound" | "stock" | NutsHouseDeliveryStage;

const TABS: { id: Tab; label: string }[] = [
  { id: "inbound", label: "Inbound" },
  { id: "READY_TO_PACK", label: "To pack" },
  { id: "PACKED", label: "To send out" },
  { id: "OUT_FOR_DELIVERY", label: "Out for delivery" },
  { id: "stock", label: "Stock" },
];

/** NUTS House console: check in what vendors bring, pack deliveries, send them out and mark them delivered. */
export function NutsHouseConsole() {
  const [tab, setTab] = useState<Tab>("inbound");
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: queryKey.admin.nutsHouse });

  const inbound = useQuery({
    queryKey: [...queryKey.admin.nutsHouse, "inbound"],
    enabled: tab === "inbound",
    staleTime: 15_000,
    queryFn: async () => (await adminFulfillmentService.inbound()).data,
  });
  const deliveries = useQuery({
    queryKey: [...queryKey.admin.nutsHouse, "deliveries", tab],
    enabled: tab !== "inbound" && tab !== "stock",
    staleTime: 15_000,
    queryFn: async () => (await adminFulfillmentService.deliveries(tab as NutsHouseDeliveryStage)).data,
  });

  const onError = (fallback: string) => (error: unknown) =>
    toast.error(getApiErrorMessage(error, fallback));

  const checkIn = useMutation({
    mutationFn: (v: { id: string; result: "ACCEPTED" | "REJECTED"; note?: string }) =>
      adminFulfillmentService.checkIn(v.id, v.result, v.note),
    onSuccess: () => {
      setRejecting(null);
      setReason("");
      void refresh();
    },
    onError: onError("Could not check the items in"),
  });
  const step = useMutation({
    mutationFn: (v: { id: string; action: "pack" | "dispatch" | "deliver" }) =>
      adminFulfillmentService[v.action](v.id),
    onSuccess: () => void refresh(),
    onError: onError("Could not update the delivery"),
  });

  const inboundColumns: Column<DropOffDto>[] = [
    { key: "order", header: "Order", render: (r) => <span className="font-mono text-xs font-semibold">#{r.orderNumber}</span> },
    { key: "vendor", header: "Store", render: (r) => <span className="text-xs">{r.vendor.storeName}</span> },
    {
      key: "items",
      header: "Items",
      render: (r) => (
        <ul className="space-y-0.5 text-xs">
          {r.items.map((item, i) => (
            <li key={i}>
              {item.quantity} × {item.name}
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (r) => (
        <div className="flex flex-col items-start gap-1">
          <DropOffStatusBadge status={r.status} />
          <span className="text-[11px] text-muted-foreground">{dueLabel(r.dueAt)}</span>
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      render: (r) =>
        r.status === "DROPPED_OFF" ? (
          rejecting === r.id ? (
            <div className="flex items-center justify-end gap-1.5">
              <input
                aria-label="Reason for rejecting"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="What is wrong?"
                className="h-8 w-44 rounded-lg border border-border bg-card px-2 text-xs"
              />
              <Button
                size="sm"
                variant="destructive"
                disabled={!reason.trim() || checkIn.isPending}
                onClick={() => checkIn.mutate({ id: r.id, result: "REJECTED", note: reason.trim() })}
                className="h-8 rounded-lg px-2.5 text-xs"
              >
                Reject
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRejecting(null)} className="h-8 px-2 text-xs">
                Cancel
              </Button>
            </div>
          ) : (
            <div className="flex justify-end gap-1.5">
              <Button
                size="sm"
                disabled={checkIn.isPending}
                onClick={() => checkIn.mutate({ id: r.id, result: "ACCEPTED" })}
                className="h-8 rounded-lg px-2.5 text-xs"
              >
                Accept
              </Button>
              <Button size="sm" variant="outline" onClick={() => setRejecting(r.id)} className="h-8 rounded-lg px-2.5 text-xs">
                Reject
              </Button>
            </div>
          )
        ) : null,
    },
  ];

  const ACTION: Record<NutsHouseDeliveryStage, { action: "pack" | "dispatch" | "deliver"; label: string }> = {
    READY_TO_PACK: { action: "pack", label: "Mark packed" },
    PACKED: { action: "dispatch", label: "Send out" },
    OUT_FOR_DELIVERY: { action: "deliver", label: "Mark delivered" },
  };

  const deliveryColumns: Column<NutsHouseDeliveryDto>[] = [
    { key: "order", header: "Order", render: (r) => <span className="font-mono text-xs font-semibold">#{r.orderNumber}</span> },
    { key: "vendors", header: "From", render: (r) => <span className="text-xs">{r.vendors.join(", ")}</span> },
    { key: "address", header: "Deliver to", render: (r) => <span className="line-clamp-2 text-xs text-muted-foreground">{r.shippingAddress ?? "No address on file"}</span> },
    {
      key: "actions",
      header: "",
      render: (r) => {
        if (tab === "inbound" || tab === "stock") return null;
        const next = ACTION[tab];
        return (
          <div className="flex justify-end">
            <Button size="sm" disabled={step.isPending} onClick={() => step.mutate({ id: r.id, action: next.action })} className="h-8 rounded-lg px-2.5 text-xs">
              {next.label}
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="NUTS House stages" className="flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              tab === t.id ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "stock" ? (
        <StockTable viewer="admin" />
      ) : tab === "inbound" ? (
        <DataTable
          columns={inboundColumns}
          data={inbound.data ?? []}
          isLoading={inbound.isLoading}
          isFetching={inbound.isFetching}
          emptyMessage="Nothing is waiting at NUTS House."
        />
      ) : (
        <DataTable
          columns={deliveryColumns}
          data={deliveries.data ?? []}
          isLoading={deliveries.isLoading}
          isFetching={deliveries.isFetching}
          emptyMessage="No deliveries at this stage."
        />
      )}
    </div>
  );
}
