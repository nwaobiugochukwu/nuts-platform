"use client";

import { orderParcelService } from "@/api";
import type { HandoverStatus, ParcelStatus } from "@/api/dto/fulfillment";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuery } from "@tanstack/react-query";
import { Check, Circle } from "lucide-react";

const STORE_LINE: Record<HandoverStatus, string> = {
  AWAITING_HANDOVER: "is preparing your items",
  HANDED_OVER: "has brought your items to our hub",
  ACCEPTED: "items are at our hub",
  REJECTED: "had a problem with the items; we will contact you",
  LATE: "is running late with your items",
  CANCELLED: "items were cancelled",
};

function stages(status: ParcelStatus) {
  const packed = ["PACKED", "DISPATCH_REQUESTED", "RIDER_ASSIGNED", "OUT_FOR_DELIVERY", "ARRIVING", "DELIVERED"].includes(status);
  const out = ["OUT_FOR_DELIVERY", "ARRIVING", "DELIVERED"].includes(status);
  const delivered = status === "DELIVERED";
  return [
    { label: "All items at our hub", done: packed || status === "READY_TO_PACK" },
    { label: "Packed together as one parcel", done: packed },
    { label: "Out for delivery", done: out },
    { label: "Delivered", done: delivered },
  ];
}

/** One parcel for the whole order: each store's part, then the steps from our hub to the door. */
export function OrderParcelTimeline({ orderId }: { orderId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["order", orderId, "parcel"],
    staleTime: 30_000,
    retry: false,
    queryFn: async () => (await orderParcelService.get(orderId)).data,
  });

  if (isLoading) {
    return <Skeleton className="h-40 w-full rounded-2xl" />;
  }
  // An order that is not paid yet has no parcel; show nothing rather than an error.
  if (isError || !data) return null;

  return (
    <section aria-labelledby="parcel-heading" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h2 id="parcel-heading" className="text-sm font-semibold text-foreground">
        Delivery progress
      </h2>
      <ul className="mt-3 space-y-1.5 text-xs text-muted-foreground">
        {data.vendors.map((vendor) => (
          <li key={vendor.storeName}>
            <span className="font-medium text-foreground">{vendor.storeName}</span> {STORE_LINE[vendor.status]}
          </li>
        ))}
      </ul>
      <ol className="mt-4 space-y-2">
        {stages(data.status).map((stage) => (
          <li key={stage.label} className="flex items-center gap-2.5 text-sm">
            {stage.done ? (
              <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            ) : (
              <Circle className="h-4 w-4 text-muted-foreground/50" aria-hidden="true" />
            )}
            <span className={stage.done ? "text-foreground" : "text-muted-foreground"}>{stage.label}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
