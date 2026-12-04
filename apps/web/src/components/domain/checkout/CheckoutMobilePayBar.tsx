"use client";

import { Button } from "@/components/ui/button";
import { formatPrice } from "@/lib/util";
import { CreditCard, Loader2 } from "lucide-react";
import type { UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import type { AddressForm } from "./checkout.model";

interface Props {
  form: UseFormReturn<AddressForm>;
  effectiveAddressMode: "default" | "new";
  handleCheckoutSubmit: (address?: AddressForm) => void;
  totalAmount: number;
  checkoutPending: boolean;
  isApplyingDiscount: boolean;
  isSyncingVoucher: boolean;
}

/** The fixed "Total due / Proceed to Pay" bar at the bottom of the screen on phones. */
export function CheckoutMobilePayBar({
  form,
  effectiveAddressMode,
  handleCheckoutSubmit,
  totalAmount,
  checkoutPending,
  isApplyingDiscount,
  isSyncingVoucher,
}: Props) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-4 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(0,0,0,0.08)] backdrop-blur-xl lg:hidden">
      <div className="mx-auto flex max-w-lg items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Total due
          </p>
          <p className="truncate text-base sm:text-lg font-extrabold text-foreground">
            {formatPrice(totalAmount)}
          </p>
        </div>
        <Button
          type="button"
          onClick={() => {
            if (effectiveAddressMode === "default") {
              handleCheckoutSubmit();
            } else {
              form.handleSubmit(
                (v) => handleCheckoutSubmit(v),
                (errors) => {
                  const firstError = Object.values(errors)[0];
                  if (firstError?.message) {
                    toast.error(String(firstError.message));
                  } else {
                    toast.error("Please fill in all required shipping address fields.");
                  }
                }
              )();
            }
          }}
          disabled={checkoutPending || isApplyingDiscount || isSyncingVoucher}
          className="h-11 rounded-xl px-5 sm:px-6 text-xs sm:text-sm font-bold shadow-sm cursor-pointer shrink-0"
        >
          {checkoutPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Processing…</span>
            </>
          ) : (
            <span className="flex items-center gap-1.5">
              Proceed to Pay
              <CreditCard className="h-4 w-4" />
            </span>
          )}
        </Button>
      </div>
    </div>
  );
}
