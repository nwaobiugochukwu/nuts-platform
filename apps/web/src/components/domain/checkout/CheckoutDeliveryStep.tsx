"use client";

import { formatPrice } from "@/lib/util";
import { Truck } from "lucide-react";

/** Step 2: the delivery method and what it costs. */
export function CheckoutDeliveryStep({ deliveryCharge }: { deliveryCharge: number }) {
  return (
    <div className="rounded-2xl sm:rounded-3xl border border-border bg-card p-4 sm:p-6 lg:p-7 shadow-xs">
      <div className="flex items-center gap-2.5 mb-3.5 sm:mb-5">
        <span className="flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
          2
        </span>
        <h2 className="text-base sm:text-lg font-semibold text-foreground">
          Delivery Method
        </h2>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-xl sm:rounded-2xl border-2 border-primary bg-primary/5 p-3 sm:p-4">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3.5">
          <div className="flex h-8 w-8 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Truck className="h-4 w-4 sm:h-5 sm:w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-semibold text-foreground truncate">
              Standard Express Dispatch
            </p>
            <p className="text-[11px] sm:text-xs text-muted-foreground truncate">
              Estimated 24 – 48 business hours
            </p>
          </div>
        </div>
        <span className="shrink-0 text-xs sm:text-sm font-bold text-foreground">
          {deliveryCharge > 0 ? formatPrice(deliveryCharge) : "Free"}
        </span>
      </div>
    </div>
  );
}
