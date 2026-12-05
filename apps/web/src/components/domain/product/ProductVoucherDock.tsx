"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { useState } from "react";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { Check, Copy, Sparkles, Tag, Ticket } from "lucide-react";
import { useProductDeal } from "@/hooks/use-product-deals";
import { useDiscountStore } from "@/zustand/discount";
import { useClaimVoucher } from "@/hooks/use-claim-voucher";
import { formatPrice } from "@/lib/util";
import type { ProductDealWithVouchers, ProductVoucherSummaryDto } from "@/api/dto/discount";

interface ProductVoucherDockProps {
  productId: string;
  /** The deal the server drew the page with (the guest view), so the panel is there on first paint. */
  initialDeal?: ProductDealWithVouchers | null;
}

/**
 * Every offer on a product. All figures (the saving, the deal price, whether it applies, how much
 * more must be spent) are worked out by the server with the rules checkout uses, so nothing here
 * does discount maths and the page can never disagree with the price that is charged.
 */
export function ProductVoucherDock({ productId, initialDeal }: ProductVoucherDockProps) {
  const { data: dealData, isLoading } = useProductDeal(productId, initialDeal);
  const { claim } = useClaimVoucher();
  const claimedCodes = useDiscountStore((state) => state.claimedCodes);
  const appliedDiscounts = useDiscountStore((state) => state.appliedDiscounts);
  const isVoucherClaimed = (code: string) =>
    claimedCodes.includes(code) || appliedDiscounts.some((d) => d.code === code);
  const [justClaimedCode, setJustClaimedCode] = useState<string | null>(null);

  const rawVouchers = dealData?.allVouchers;
  const vouchers: ProductVoucherSummaryDto[] = Array.isArray(rawVouchers)
    ? rawVouchers
    : [];

  const bestVoucherCode = dealData?.bestDiscount?.code;

  // The collapsed panel's height is reserved while the offers load, so the page below does not jump.
  if (isLoading) {
    return <Skeleton className="mt-6 h-[3.75rem] w-full rounded-2xl" />;
  }
  if (vouchers.length === 0) {
    return null;
  }

  const handleClaim = (voucher: ProductVoucherSummaryDto, e: React.MouseEvent) => {
    e.stopPropagation();
    void claim(voucher.code).then((claimed) => {
      if (!claimed) return;
      setJustClaimedCode(voucher.code);
      setTimeout(() => {
        setJustClaimedCode(null);
      }, 3000);
    });
  };

  return (
    <CollapsibleSection
      className="mt-6 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.03] p-3 dark:border-emerald-500/20 dark:bg-emerald-950/10 sm:p-4"
      contentClassName="mt-3 border-t border-dashed border-emerald-500/20 pt-3"
      header={
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <Ticket className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h4 className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm font-bold text-foreground">
              Available Deals &amp; Vouchers
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                {vouchers.length} {vouchers.length === 1 ? "offer" : "offers"}
              </span>
            </h4>
            <p className="text-[11px] text-muted-foreground">Tap to see offers · auto-applies at checkout</p>
          </div>
        </div>
      }
    >
      {/* Voucher Tickets List */}
      <div className="space-y-2.5">
        {vouchers.map((voucher) => {
          const isClaimed =
            isVoucherClaimed(voucher.code) || justClaimedCode === voucher.code;

          const isUsed = voucher.usedByYou === true;
          const isBest = !isUsed && voucher.code === bestVoucherCode;
          const needsQuantity = (voucher.minQuantity ?? 1) > 1;
          const meetsMinSpend = voucher.isApplicable === true;
          const spendDeficit = voucher.minOrderShortfall ?? 0;

          return (
            <div
              key={voucher.id}
              className={`relative overflow-hidden rounded-xl border p-3 transition-all ${
                isUsed
                  ? "border-border/60 bg-muted/30 opacity-70"
                  : isClaimed
                  ? "border-emerald-500 bg-emerald-50/60 dark:border-emerald-500 dark:bg-emerald-950/25 shadow-xs"
                  : isBest
                    ? "border-emerald-500/40 bg-card hover:border-emerald-500/60 shadow-2xs"
                    : "border-border/80 bg-card hover:border-border"
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                {/* Left voucher details */}
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {/* Badge for scope */}
                    <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-neutral-200/80 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200">
                      {voucher.scope === "VENDOR" ? "Store Deal" : "Platform Promo"}
                    </span>

                    {/* Best Deal badge */}
                    {isBest && meetsMinSpend && (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                        <Sparkles className="h-3 w-3" />
                        Best Value Deal
                      </span>
                    )}

                    {/* Applicability status badge */}
                    {voucher.autoApply && (
                      <span className="inline-flex items-center gap-1 rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                        Automatic
                      </span>
                    )}
                    {isUsed ? (
                      <span className="inline-flex items-center gap-1 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                        You have used this
                      </span>
                    ) : needsQuantity ? (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                        Buy {voucher.minQuantity}+ to unlock
                      </span>
                    ) : meetsMinSpend ? (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                        {voucher.autoApply ? "✓ Applied at checkout" : "✓ Applies Instantly"}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                        Add {formatPrice(spendDeficit)} to unlock
                      </span>
                    )}

                    {/* Code pill: automatic offers have no code to show */}
                    {!voucher.autoApply && (
                      <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-foreground bg-secondary/80 px-2 py-0.5 rounded border border-border/60">
                        <Tag className="h-3 w-3 text-muted-foreground" />
                        {voucher.code}
                      </span>
                    )}
                  </div>

                  {/* Description & Savings */}
                  <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                      {voucher.type === "PERCENTAGE"
                        ? `${voucher.value}% OFF`
                        : `Save ${formatPrice(voucher.value)}`}
                    </span>
                    {voucher.autoApply && voucher.description && (
                      <span className="text-xs font-medium text-foreground">{voucher.description}</span>
                    )}
                    {meetsMinSpend && voucher.dealPrice !== undefined && voucher.estimatedSavings > 0 && (
                      <span className="text-xs text-muted-foreground">
                        (Pay {formatPrice(voucher.dealPrice)} on this item)
                      </span>
                    )}
                  </div>

                  {/* Conditions & limits */}
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                    {voucher.minOrderAmount > 0 ? (
                      meetsMinSpend ? (
                        <span>✓ Min. order {formatPrice(voucher.minOrderAmount)} met</span>
                      ) : (
                        <span className="text-amber-600 dark:text-amber-400 font-medium">
                          Min. spend {formatPrice(voucher.minOrderAmount)} (Add {formatPrice(spendDeficit)} more)
                        </span>
                      )
                    ) : (
                      <span>No minimum spend</span>
                    )}

                    {voucher.maxDiscountAmount && voucher.maxDiscountAmount > 0 && (
                      <span>• Max savings {formatPrice(voucher.maxDiscountAmount)}</span>
                    )}
                  </div>
                </div>

                {/* Right: Claim Action Button */}
                <div className="shrink-0 flex items-center sm:self-center">
                  {isUsed ? (
                    <span className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-secondary px-3.5 py-1.5 text-xs font-semibold text-muted-foreground sm:w-auto">
                      <Check className="h-3.5 w-3.5" />
                      Used
                    </span>
                  ) : voucher.autoApply ? (
                    <span className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-500/10 px-3.5 py-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300 sm:w-auto">
                      <Check className="h-3.5 w-3.5" />
                      No code needed
                    </span>
                  ) : (
                  <button
                    type="button"
                    onClick={(e) => handleClaim(voucher, e)}
                    className={`flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all ${
                      isClaimed
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "bg-foreground text-background hover:bg-foreground/90 active:scale-95"
                    }`}
                  >
                    {isClaimed ? (
                      <>
                        <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                        <span>Claimed</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Claim Voucher</span>
                      </>
                    )}
                  </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </CollapsibleSection>
  );
}
