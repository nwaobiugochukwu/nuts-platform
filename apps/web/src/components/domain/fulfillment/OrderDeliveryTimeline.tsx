"use client";

import { orderDeliveryService } from "@/api";
import type { DeliveryStatus } from "@/api/dto/fulfillment";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuery } from "@tanstack/react-query";
import { Check, Circle } from "lucide-react";

const PACKED: DeliveryStatus[] = ["PACKED", "DISPATCH_REQUESTED", "RIDER_ASSIGNED", "OUT_FOR_DELIVERY", "ARRIVING", "DELIVERED"];
const OUT: DeliveryStatus[] = ["OUT_FOR_DELIVERY", "ARRIVING", "DELIVERED"];

/** The same four steps for every order. Where an item was before it reached us is never shown. */
function steps(status: DeliveryStatus) {
  return [
    { label: "Preparing your order", done: true },
    { label: "Packed", done: PACKED.includes(status) },
    { label: "Out for delivery", done: OUT.includes(status) },
    { label: "Delivered", done: status === "DELIVERED" },
  ];
}

export function OrderDeliveryTimeline({ orderId }: { orderId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["order", orderId, "delivery"],
    staleTime: 30_000,
    retry: false,
    queryFn: async () => (await orderDeliveryService.get(orderId)).data,
  });

  if (isLoading) return <Skeleton className="h-36 w-full rounded-2xl" />;
  // An order that is not paid yet has no delivery; show nothing rather than an error.
  if (isError || !data) return null;

  return (
    <section aria-labelledby="delivery-heading" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h2 id="delivery-heading" className="text-sm font-semibold text-foreground">
        Your delivery
      </h2>
      {data.delayed && (
        <p role="status" className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          Taking a little longer than expected. We will update your arrival time as soon as we can.
        </p>
      )}
      <ol className="mt-4 space-y-2">
        {steps(data.status).map((step) => (
          <li key={step.label} className="flex items-center gap-2.5 text-sm">
            {step.done ? (
              <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            ) : (
              <Circle className="h-4 w-4 text-muted-foreground/50" aria-hidden="true" />
            )}
            <span className={step.done ? "text-foreground" : "text-muted-foreground"}>{step.label}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
