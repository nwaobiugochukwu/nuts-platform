"use client";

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
import { formatPrice } from "@/lib/util";
import { Package, Search } from "lucide-react";
import { FormProvider, useWatch, type UseFormReturn } from "react-hook-form";
import type {
  CreateDiscountFormData,
  VendorDiscount,
  VendorProductOption,
} from "./vendor-discount.model";

export type ScopeMode = "all" | "specific";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingDiscount: VendorDiscount | null;
  methods: UseFormReturn<CreateDiscountFormData>;
  vendorProducts: VendorProductOption[];
  productSearch: string;
  onProductSearchChange: (value: string) => void;
  scopeMode: ScopeMode;
  onScopeModeChange: (mode: ScopeMode) => void;
  isSaving: boolean;
  onCreate: (values: CreateDiscountFormData) => void;
  onUpdate: (id: string, values: CreateDiscountFormData) => void;
}

/** The create / edit store coupon dialog. */
export function VendorDiscountFormDialog({
  open,
  onOpenChange,
  editingDiscount,
  methods,
  vendorProducts,
  productSearch,
  onProductSearchChange,
  scopeMode,
  onScopeModeChange,
  isSaving,
  onCreate,
  onUpdate,
}: Props) {
  const selectedType = useWatch({ control: methods.control, name: "type" });
  const selectedAuto = Boolean(useWatch({ control: methods.control, name: "autoApply" }));
  const selectedProductIds =
    useWatch({ control: methods.control, name: "applicableProductIds" }) ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1.5rem)] sm:w-full max-w-lg max-h-[90dvh] sm:max-h-[85dvh] rounded-2xl sm:rounded-3xl p-4 sm:p-6 md:p-8 flex flex-col gap-0 overflow-hidden">
        <DialogHeader className="pb-3 border-b border-border/50 shrink-0">
          <DialogTitle className="text-base sm:text-lg font-bold pr-6">
            {editingDiscount
              ? `Edit Coupon: ${editingDiscount.code}`
              : "Create Store Coupon"}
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
                  message: `Total limit (${data.usageLimit}) cannot be less than current redemptions (${editingDiscount.usageCount})`,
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

            {!selectedAuto && (
              <FormInput
                name="code"
                label="Coupon Code"
                placeholder="e.g. SUMMER20"
                required
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormSelect
                name="type"
                label="Type"
                options={[
                  { value: "PERCENTAGE", label: "Percentage (%)" },
                  { value: "FIXED", label: "Fixed Amount (NGN)" },
                ]}
              />
              <FormInput
                name="value"
                label={
                  selectedType === "PERCENTAGE"
                    ? "Percentage Off (%)"
                    : "Amount Off (NGN)"
                }
                type="number"
                placeholder={selectedType === "PERCENTAGE" ? "20" : "1500"}
                required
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormInput
                name="minOrderAmount"
                label="Minimum Order Value"
                type="number"
                placeholder="0"
              />
              <FormInput
                name="usageLimit"
                label="Total Usage Limit"
                type="number"
                placeholder="Leave empty or 0 for unlimited"
                hint={
                  editingDiscount && editingDiscount.usageCount > 0
                    ? `Already redeemed: ${editingDiscount.usageCount} times`
                    : "Empty or 0 = unlimited"
                }
              />
            </div>

            <FormInput
              name="expiresAt"
              label="Expiration Date & Time (Optional)"
              type="datetime-local"
            />

            <div className="flex items-start gap-3 rounded-2xl border border-border/80 bg-muted/20 p-3 sm:p-4">
              <input
                type="checkbox"
                id="stackable"
                {...methods.register("stackable")}
                className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
              />
              <label htmlFor="stackable" className="text-xs cursor-pointer select-none">
                <span className="font-semibold text-foreground block">Can be combined with a platform voucher</span>
                <span className="text-muted-foreground block text-[11px] mt-0.5">
                  Shoppers can use this store voucher together with one combinable platform voucher. The platform voucher then applies to what is left. Leave off to make it exclusive.
                </span>
              </label>
            </div>

            {/* Product Application Scope */}
            <div className="space-y-2 rounded-2xl border border-border/80 bg-muted/20 p-3 sm:p-4">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <Package className="h-3.5 w-3.5 text-primary" />
                  Applicable Products
                </label>
                <span className="text-[11px] text-muted-foreground">
                  {scopeMode === "all"
                    ? "Applies to entire store catalog"
                    : `${selectedProductIds.length} of ${vendorProducts.length} selected`}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onScopeModeChange("all");
                    methods.setValue("applicableProductIds", []);
                  }}
                  className={`rounded-xl px-3 py-2 text-xs font-semibold border transition-all ${
                    scopeMode === "all"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border/80 bg-card text-muted-foreground hover:bg-secondary"
                  }`}
                >
                  All Store Products
                </button>
                <button
                  type="button"
                  onClick={() => onScopeModeChange("specific")}
                  className={`rounded-xl px-3 py-2 text-xs font-semibold border transition-all ${
                    scopeMode === "specific"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border/80 bg-card text-muted-foreground hover:bg-secondary"
                  }`}
                >
                  Specific Products
                </button>
              </div>

              {scopeMode === "specific" && (
                <div className="space-y-2 pt-2 border-t border-border/60">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <input
                      type="text"
                      value={productSearch}
                      onChange={(e) => onProductSearchChange(e.target.value)}
                      placeholder="Search your products by name or SKU..."
                      className="w-full rounded-xl border border-border/80 bg-background py-1.5 pl-8 pr-3 text-xs focus:border-primary focus:outline-none"
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-muted-foreground px-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        const allIds = vendorProducts.map((p) => p.id);
                        methods.setValue("applicableProductIds", allIds);
                      }}
                      className="text-primary hover:underline font-medium"
                    >
                      Select all ({vendorProducts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => methods.setValue("applicableProductIds", [])}
                      className="text-muted-foreground hover:text-foreground font-medium"
                    >
                      Clear selection
                    </button>
                  </div>

                  <div className="max-h-40 overflow-y-auto divide-y divide-border/40 rounded-xl border border-border/80 bg-background p-1 space-y-0.5">
                    {vendorProducts.length === 0 ? (
                      <p className="p-3 text-center text-xs text-muted-foreground">
                        No products found in your catalog.
                      </p>
                    ) : (
                      vendorProducts
                        .filter((p) => {
                          const q = productSearch.trim().toLowerCase();
                          return (
                            !q ||
                            p.name.toLowerCase().includes(q) ||
                            p.sku.toLowerCase().includes(q)
                          );
                        })
                        .map((product) => {
                          const isChecked = selectedProductIds.includes(product.id);
                          return (
                            <label
                              key={product.id}
                              className={`flex items-center gap-2.5 p-2 rounded-lg cursor-pointer transition-colors text-xs ${
                                isChecked
                                  ? "bg-primary/5 text-foreground font-medium"
                                  : "text-muted-foreground hover:bg-muted/40"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    methods.setValue("applicableProductIds", [
                                      ...selectedProductIds,
                                      product.id,
                                    ]);
                                  } else {
                                    methods.setValue(
                                      "applicableProductIds",
                                      selectedProductIds.filter((id) => id !== product.id),
                                    );
                                  }
                                }}
                                className="h-3.5 w-3.5 rounded border-border text-primary focus:ring-primary"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-semibold text-foreground">
                                  {product.name}
                                </div>
                                <div className="text-[10px] text-muted-foreground">
                                  SKU: {product.sku} • {formatPrice(product.price)}
                                </div>
                              </div>
                            </label>
                          );
                        })
                    )}
                  </div>
                </div>
              )}
            </div>

            <FormTextarea
              name="description"
              label={selectedAuto ? "Offer name (shown to shoppers)" : "Campaign Purpose (Optional)"}
              placeholder={
                selectedAuto
                  ? "e.g. 10% off when you buy 3 or more"
                  : "e.g. Weekend special promotional coupon"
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
