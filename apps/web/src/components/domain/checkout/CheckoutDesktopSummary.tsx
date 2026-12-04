"use client";

import type { CartItemResponseDto } from "@/api/dto/cart";
import { RemoteImage } from "@/components/ui/RemoteImage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatPrice } from "@/lib/util";
import type { AppliedDiscount } from "@/zustand/discount";
import { Loader2, ShoppingBag, Tag } from "lucide-react";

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
}

/** The sticky order review and pay button on large screens. */
export function CheckoutDesktopSummary({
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
}: Props) {
  return (
    <aside className="hidden lg:block space-y-4 sm:space-y-6 rounded-2xl sm:rounded-3xl border border-border bg-card p-4 sm:p-6 lg:p-7 shadow-xs lg:sticky lg:top-24">
      <div className="flex items-center justify-between">
        <h2 className="text-base sm:text-lg font-bold text-foreground">
          Order Review
        </h2>
        <span className="text-xs font-semibold text-muted-foreground bg-secondary px-2.5 py-0.5 rounded-full">
          {items.length} {items.length === 1 ? "item" : "items"}
        </span>
      </div>

      {/* Itemized List with Responsive Containment */}
      <div className="max-h-64 sm:max-h-80 divide-y divide-border/60 overflow-y-auto pr-1 overscroll-contain [scrollbar-width:thin]">
        {items.map((item) => {
          const img =
            item.product.images && item.product.images.length > 0
              ? item.product.images[0]?.url
              : null;

          return (
            <div key={item.id} className="flex items-center gap-3 py-3 first:pt-0">
              <div className="relative h-12 w-12 sm:h-14 sm:w-14 shrink-0 overflow-hidden rounded-xl bg-secondary border border-border/50">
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
                <p className="text-xs sm:text-sm font-medium text-foreground truncate">
                  {item.product.name}
                </p>
                <p className="text-[11px] sm:text-xs text-muted-foreground">
                  Qty: {item.quantity} × {formatPrice(item.price)}
                </p>
              </div>

              <span className="text-xs sm:text-sm font-semibold text-foreground shrink-0">
                {formatPrice(item.price * item.quantity)}
              </span>
            </div>
          );
        })}
      </div>

      {/* Discount Code Input / Applied State */}
      <div>
        <label
          htmlFor="checkout-discount-code"
          className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-muted-foreground block mb-1.5"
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
              id="checkout-discount-code"
              name="discountCode"
              aria-label="Discount code"
              placeholder="Discount code"
              value={discountCode}
              onChange={(e) => setDiscountCode(e.target.value)}
              disabled={checkoutPending || isApplyingDiscount || isSyncingVoucher}
              className="h-10 rounded-xl bg-background text-xs sm:text-sm uppercase min-w-0"
            />
            <Button
              type="button"
              variant="outline"
              onClick={handleApplyDiscount}
              disabled={checkoutPending || isApplyingDiscount || isSyncingVoucher || !discountCode.trim()}
              className="h-10 rounded-xl px-4 text-xs sm:text-sm font-semibold shrink-0"
            >
              {isApplyingDiscount ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                "Apply"
              )}
            </Button>
          </div>
        )}
      </div>

      {/* Pricing Breakdown */}
      <div className="space-y-2.5 border-t border-border pt-4 text-xs sm:text-sm">
        <div className="flex justify-between text-muted-foreground">
          <span>Subtotal</span>
          <span className="font-semibold text-foreground">
            {formatPrice(subtotal)}
          </span>
        </div>

        <div className="flex justify-between text-muted-foreground">
          <span>Delivery</span>
          <span className="font-semibold text-foreground">
            {deliveryCharge > 0 ? formatPrice(deliveryCharge) : "Free"}
          </span>
        </div>

        <div className="flex justify-between text-muted-foreground">
          <span>Service Fee</span>
          <span className="font-semibold text-foreground">
            {serviceCharge > 0 ? formatPrice(serviceCharge) : "Free"}
          </span>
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

        <div className="border-t border-border pt-3 flex justify-between text-base sm:text-lg font-bold text-foreground">
          <span>Total Due</span>
          <span>{formatPrice(totalAmount)}</span>
        </div>
      </div>

      {/* Desktop Pay Button */}
      <Button
        type="submit"
        form="checkout-form"
        disabled={checkoutPending || isApplyingDiscount || isSyncingVoucher}
        className="hidden w-full rounded-full bg-primary py-6 text-sm sm:text-base font-semibold text-primary-foreground shadow-md transition-all hover:bg-primary/90 lg:flex lg:items-center lg:justify-center lg:gap-2 cursor-pointer"
      >
        {checkoutPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Processing Payment...</span>
          </>
        ) : (
          <span>Pay {formatPrice(totalAmount)}</span>
        )}
      </Button>
    </aside>
  );
}
