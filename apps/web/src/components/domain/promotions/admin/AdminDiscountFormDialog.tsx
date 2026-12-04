"use client";

import type { CategoryResponseDto } from "@/api/dto/category";
import { AutomaticDiscountFields } from "@/components/domain/promotions/AutomaticDiscountFields";
import { FormInput } from "@/components/form/FormInput";
import { FormSelect } from "@/components/form/FormSelect";
import { FormTextarea } from "@/components/form/FormTextarea";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormProvider, useWatch, type UseFormReturn } from "react-hook-form";
import { AdminCategorySelector } from "./AdminCategorySelector";
import type { AdminDiscount, CreateDiscountFormData } from "./admin-discount.model";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingDiscount: AdminDiscount | null;
  methods: UseFormReturn<CreateDiscountFormData>;
  categories: CategoryResponseDto[];
  isSaving: boolean;
  onCreate: (values: CreateDiscountFormData) => void;
  onUpdate: (id: string, values: CreateDiscountFormData) => void;
}

/** The create / edit coupon dialog. */
export function AdminDiscountFormDialog({
  open,
  onOpenChange,
  editingDiscount,
  methods,
  categories,
  isSaving,
  onCreate,
  onUpdate,
}: Props) {
  const selectedType = useWatch({ control: methods.control, name: "type" });
  const selectedAuto = Boolean(useWatch({ control: methods.control, name: "autoApply" }));
  const selectedCategoryIds =
    (useWatch({ control: methods.control, name: "applicableCategoryIds" }) as string[] | undefined) ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1.5rem)] sm:w-full max-w-lg max-h-[90dvh] sm:max-h-[85dvh] rounded-2xl sm:rounded-3xl p-4 sm:p-6 md:p-8 flex flex-col gap-0 overflow-hidden">
        <DialogHeader className="pb-3 border-b border-border/50 shrink-0">
          <DialogTitle className="text-base sm:text-lg font-bold pr-6">
            {editingDiscount
              ? `Edit Coupon: ${editingDiscount.code}`
              : "Create Promotion Coupon"}
          </DialogTitle>
        </DialogHeader>

        <FormProvider {...methods}>
          <form
            onSubmit={methods.handleSubmit((data) => {
              if (
                editingDiscount &&
                data.usageLimit !== null &&
                data.usageLimit !== undefined &&
                data.usageLimit < editingDiscount.usageCount
              ) {
                methods.setError("usageLimit", {
                  type: "manual",
                  message: `Global limit (${data.usageLimit}) cannot be less than current redemptions (${editingDiscount.usageCount})`,
                });
                return;
              }
              return editingDiscount
                ? onUpdate(editingDiscount.id, data)
                : onCreate(data);
            })}
            className="space-y-4 pt-3 overflow-y-auto pr-1 sm:pr-2 flex-1 overscroll-contain"
          >
            <AutomaticDiscountFields locked={Boolean(editingDiscount)} />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {!selectedAuto && (
                <FormInput
                  name="code"
                  label="Discount Coupon Code"
                  placeholder="e.g. FLASH25"
                  required
                />
              )}

              <FormSelect
                name="type"
                label="Discount Calculation"
                options={[
                  { value: "PERCENTAGE", label: "Percentage Off (%)" },
                  { value: "FIXED", label: "Fixed Amount (NGN)" },
                ]}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormInput
                name="value"
                label={
                  selectedType === "PERCENTAGE"
                    ? "Percentage Off (%)"
                    : "Discount Amount (NGN)"
                }
                type="number"
                placeholder={selectedType === "PERCENTAGE" ? "20" : "2500"}
                required
              />

              <FormInput
                name="minOrderAmount"
                label="Minimum Basket Size (NGN)"
                type="number"
                placeholder="0"
              />
            </div>

            {selectedType === "PERCENTAGE" && (
              <FormInput
                name="maxDiscountAmount"
                label="Maximum Discount Cap (NGN, Optional)"
                type="number"
                placeholder="e.g. 5000"
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormInput
                name="usageLimit"
                label="Global Usage Limit"
                type="number"
                placeholder="Leave empty or 0 for unlimited"
                hint={
                  editingDiscount && editingDiscount.usageCount > 0
                    ? `Already redeemed: ${editingDiscount.usageCount} times`
                    : "Empty or 0 = unlimited"
                }
              />

              <FormInput
                name="perUserUsageLimit"
                label="Per-Customer Usage Limit"
                type="number"
                placeholder="e.g. 1 (once per user)"
                hint="Empty or 0 = unlimited"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormInput
                name="startsAt"
                label="Campaign Start Date &amp; Time (optional)"
                type="datetime-local"
                hint="Leave blank for immediate activation. Set to schedule a future launch with countdown timer."
              />

              <FormInput
                name="expiresAt"
                label="Campaign Expiry Date &amp; Time (optional)"
                type="datetime-local"
                hint="Leave blank for no expiry. Set to schedule an end date with live countdown timer."
              />
            </div>

            <div className="space-y-3 rounded-xl border border-border/80 bg-neutral-50/70 p-3.5 dark:bg-neutral-900/50">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Audience & Storefront Targeting
              </h4>

              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  id="firstOrderOnly"
                  {...methods.register("firstOrderOnly")}
                  className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                />
                <label htmlFor="firstOrderOnly" className="text-xs cursor-pointer select-none">
                  <span className="font-semibold text-foreground block">First-Time Buyers Only</span>
                  <span className="text-muted-foreground block text-[11px] mt-0.5">
                    Strictly limit this discount code to new shoppers who haven&apos;t bought any item before. Existing buyers will be rejected at checkout.
                  </span>
                </label>
              </div>

              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  id="stackable"
                  {...methods.register("stackable")}
                  className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                />
                <label htmlFor="stackable" className="text-xs cursor-pointer select-none">
                  <span className="font-semibold text-foreground block">Can be combined with another voucher</span>
                  <span className="text-muted-foreground block text-[11px] mt-0.5">
                    Shoppers can use this together with ONE other combinable voucher (one store voucher plus one platform voucher). Leave off to make it exclusive.
                  </span>
                </label>
              </div>

              <div className="flex items-start gap-3 pt-1 border-t border-border/50">
                <input
                  type="checkbox"
                  id="platformwide"
                  {...methods.register("platformwide")}
                  className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                />
                <label htmlFor="platformwide" className="text-xs cursor-pointer select-none">
                  <span className="font-semibold text-foreground block">Feature in Storefront Announcement Ticker</span>
                  <span className="text-muted-foreground block text-[11px] mt-0.5">
                    Display this campaign code in the top sticky promotion bar on the storefront for shoppers to claim in one click.
                  </span>
                </label>
              </div>
            </div>

            <AdminCategorySelector
              categories={categories}
              selectedCategoryIds={selectedCategoryIds}
              onChange={(ids) => methods.setValue("applicableCategoryIds", ids)}
            />

            <FormTextarea
              name="description"
              label={selectedAuto ? "Offer name (shown to shoppers)" : "Campaign Description"}
              placeholder={
                selectedAuto
                  ? "e.g. 10% off when you buy 3 or more"
                  : "Optional notes for campaign tracking..."
              }
            />

            <DialogFooter className="mt-4 pt-3 border-t border-border/50 shrink-0 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="rounded-xl text-xs h-9 px-4 font-semibold w-full sm:w-auto"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSaving}
                className="rounded-xl text-xs h-9 px-4 font-bold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 shadow-xs w-full sm:w-auto"
              >
                {isSaving
                  ? editingDiscount
                    ? "Saving..."
                    : "Creating..."
                  : editingDiscount
                    ? "Update Coupon"
                    : "Create Coupon"}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
