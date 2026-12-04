"use client";

import { CheckCircle2, CreditCard } from "lucide-react";

/** Step 3: the payment gateway (Paystack). */
export function CheckoutPaymentStep() {
  return (
    <div className="rounded-2xl sm:rounded-3xl border border-border bg-card p-4 sm:p-6 lg:p-7 shadow-xs">
      <div className="flex items-center gap-2.5 mb-3.5 sm:mb-5">
        <span className="flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
          3
        </span>
        <h2 className="text-base sm:text-lg font-semibold text-foreground">
          Payment Gateway
        </h2>
      </div>

      <div className="rounded-xl sm:rounded-2xl border border-border bg-secondary/30 p-3 sm:p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <CreditCard className="h-5 w-5 shrink-0 text-foreground" />
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-foreground truncate">
                Paystack Secure Checkout
              </p>
              <p className="text-[11px] sm:text-xs text-muted-foreground leading-snug">
                Cards, bank transfer, and USSD supported.
              </p>
            </div>
          </div>
          <CheckCircle2 className="h-4 w-4 sm:h-5 sm:w-5 fill-black text-white dark:fill-white dark:text-black shrink-0" />
        </div>
      </div>
    </div>
  );
}
