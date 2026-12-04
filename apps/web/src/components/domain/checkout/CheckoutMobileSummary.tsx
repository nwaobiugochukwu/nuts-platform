"use client";

import type { CartItemResponseDto } from "@/api/dto/cart";
import { RemoteImage } from "@/components/ui/RemoteImage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatPrice } from "@/lib/util";
import type { AppliedDiscount } from "@/zustand/discount";
import { ChevronDown, Loader2, ShoppingBag, Tag } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

interface Props {
  items: CartItemResponseDto[];
  subtotal: number;
  deliveryCharge: number;
  serviceCharge: number;
  totalAmount: number;
  appliedDiscounts: AppliedDiscount[];
  canAddVoucher: boolean;
  discountCode: string;
  setDiscountCode: (value: string) => void;
  isApplyingDiscount: boolean;
  isSyncingVoucher: boolean;
  checkoutPending: boolean;
  handleApplyDiscount: () => void;
  handleRemoveDiscount: (code: string) => void;
  isMobileSummaryOpen: boolean;
  setIsMobileSummaryOpen: Dispatch<SetStateAction<boolean>>;
}

/** The collapsible order summary shown above the form on phones and small tablets. */
export function CheckoutMobileSummary({
  items,
  subtotal,
  deliveryCharge,
  serviceCharge,
  totalAmount,
  appliedDiscounts,
  canAddVoucher,
  discountCode,
  setDiscountCode,
  isApplyingDiscount,
  isSyncingVoucher,
  checkoutPending,
  handleApplyDiscount,
  handleRemoveDiscount,
  isMobileSummaryOpen,
  setIsMobileSummaryOpen,
}: Props) {
  return (
    <div className="mb-5 rounded-2xl border border-border bg-card p-3.5 shadow-2xs lg:hidden">
      <button
        type="button"
        onClick={() => setIsMobileSummaryOpen((prev) => !prev)}
        className="flex w-full items-center justify-between text-xs font-semibold text-foreground cursor-pointer"
        aria-expanded={isMobileSummaryOpen}
      >
        <span className="flex items-center gap-2 min-w-0">
          <ShoppingBag className="h-4 w-4 text-muted-foreground shrink-0" />
          <span className="truncate">
            {isMobileSummaryOpen ? "Hide order summary" : `Order summary (${items.length} ${items.length === 1 ? "item" : "items"})`}
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 text-muted-foreground transition-transform duration-200 shrink-0 ${
              isMobileSummaryOpen ? "rotate-180" : ""
            }`}
          />
        </span>
        <span className="text-sm font-bold text-foreground shrink-0 pl-2">
          {formatPrice(totalAmount)}
        </span>
      </button>

      {isMobileSummaryOpen && (
        <div className="mt-3.5 space-y-3.5 border-t border-border/70 pt-3.5 animate-in fade-in-50 duration-150">
          {/* Items preview list */}
          <div className="max-h-60 divide-y divide-border/60 overflow-y-auto pr-1 overscroll-contain">
            {items.map((item) => {
              const img =
                item.product.images && item.product.images.length > 0
                  ? item.product.images[0]?.url
                  : null;

              return (
                <div key={item.id} className="flex items-center gap-3 py-2.5 first:pt-0">
                  <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-secondary border border-border/50">
                    {img ? (
                      <RemoteImage
                        src={img}
                        alt={item.product.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                        <ShoppingBag className="h-5 w-5 stroke-[1.2]" />
                      </div>
                    )}
                    <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary text-primary-foreground px-1 text-[10px] font-bold">
                      {item.quantity}
                    </span>
                  </div>

                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-foreground truncate">
                      {item.product.name}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Qty: {item.quantity} × {formatPrice(item.price)}
                    </p>
                  </div>

                  <span className="text-xs font-semibold text-foreground shrink-0">
                    {formatPrice(item.price * item.quantity)}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Price Breakdown in Mobile Summary */}
          <div className="space-y-1.5 border-t border-border/60 pt-2.5 text-xs">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span className="font-medium text-foreground">{formatPrice(subtotal)}</span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>Delivery</span>
              <span className="font-medium text-foreground">{deliveryCharge > 0 ? formatPrice(deliveryCharge) : "₦0.00"}</span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>Service Fee</span>
              <span className="font-medium text-foreground">{serviceCharge > 0 ? formatPrice(serviceCharge) : "₦0.00"}</span>
            </div>
            {appliedDiscounts.map((d) => (
              <div
                key={d.code}
                className="flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold"
              >
                <span>{d.automatic ? (d.label ?? "Automatic offer") : `Discount (${d.code})`}</span>
                <span>-{formatPrice(d.amount)}</span>
              </div>
            ))}
          </div>

          {/* Discount Code inside Mobile Summary */}
          <div className="border-t border-border/60 pt-3">
            <label
              htmlFor="mobile-checkout-discount-code"
              className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1.5"
            >
              Discount Code
            </label>
            {appliedDiscounts.length > 0 && (
              <div className="mb-2 space-y-2">
                {appliedDiscounts.map((d) => (
                  <div
                    key={d.code}
                    className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2 text-xs"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Tag className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <div className="min-w-0 truncate">
                        <span className={`font-semibold text-foreground ${d.automatic ? "" : "uppercase"}`}>
                          {d.automatic ? (d.label ?? "Automatic offer") : d.code}
                        </span>
                        {d.automatic && (
                          <span className="ml-1.5 rounded-full bg-emerald-600/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                            Auto
                          </span>
                        )}
                        <span className="ml-1 text-emerald-600 dark:text-emerald-400 font-semibold">(-{formatPrice(d.amount)})</span>
                      </div>
                    </div>
                    {!d.automatic && (
                      <button
                      type="button"
                      onClick={() => handleRemoveDiscount(d.code)}
                      disabled={checkoutPending}
                      className="text-xs text-muted-foreground hover:text-destructive transition-colors font-semibold shrink-0 pl-2 cursor-pointer disabled:opacity-50"
                    >
                      Remove
                    </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {canAddVoucher && (
              <div className="flex gap-2">
                <Input
                  id="mobile-checkout-discount-code"
                  name="discountCode"
                  aria-label="Discount code"
                  placeholder="Discount code"
                  value={discountCode}
                  onChange={(e) => setDiscountCode(e.target.value)}
                  disabled={checkoutPending || isApplyingDiscount || isSyncingVoucher}
                  className="h-9 rounded-xl bg-background text-xs uppercase min-w-0"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleApplyDiscount}
                  disabled={checkoutPending || isApplyingDiscount || isSyncingVoucher || !discountCode.trim()}
                  className="h-9 rounded-xl px-3 text-xs font-semibold shrink-0 cursor-pointer"
                >
                  {isApplyingDiscount ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    "Apply"
                  )}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
