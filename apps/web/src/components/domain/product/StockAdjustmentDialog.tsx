"use client";

import { FormInput } from "@/components/form/FormInput";
import { FormTextarea } from "@/components/form/FormTextarea";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PackagePlus } from "lucide-react";
import { FormProvider, type UseFormReturn } from "react-hook-form";
import type { StockFormData } from "./stock-adjustment.model";

export interface StockDialogCopy {
  title: string;
  currentLabel: string;
  quantityPlaceholder: string;
  noteLabel: string;
  notePlaceholder: string;
}

export const ADMIN_STOCK_COPY: StockDialogCopy = {
  title: "Adjust Inventory Stock",
  currentLabel: "Current stock level:",
  quantityPlaceholder: "e.g. 15 or -5",
  noteLabel: "Administrative Note (Optional)",
  notePlaceholder: "e.g. Warehouse recount, return inspection, restock batch #12",
};

export const VENDOR_STOCK_COPY: StockDialogCopy = {
  title: "Adjust Stock Inventory",
  currentLabel: "Available in store:",
  quantityPlaceholder: "e.g. 10 or -3",
  noteLabel: "Inventory Reason (Optional)",
  notePlaceholder: "e.g. New craft batch, personal restock, inspection deduction...",
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: { id: string; name: string; stock?: number } | null;
  copy: StockDialogCopy;
  methods: UseFormReturn<StockFormData>;
  isPending: boolean;
  onSubmit: (adjustment: { id: string; quantity: number; description?: string }) => void;
}

/** The "adjust inventory stock" dialog shared by the admin and vendor product pages. */
export function StockAdjustmentDialog({
  open,
  onOpenChange,
  product,
  copy,
  methods,
  isPending,
  onSubmit,
}: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent mobile="center" className="max-w-md rounded-2xl p-6">
        <DialogHeader>
          <DialogTitle className="text-base font-bold flex items-center gap-2">
            <PackagePlus className="h-5 w-5 text-indigo-500" />
            {copy.title}
          </DialogTitle>
        </DialogHeader>

        <FormProvider {...methods}>
          <form
            onSubmit={methods.handleSubmit((values) =>
              product &&
              onSubmit({
                id: product.id,
                quantity: values.quantity,
                description: values.description?.trim() || undefined,
              })
            )}
            className="space-y-4 pt-2"
          >
            <div className="rounded-xl bg-neutral-50 dark:bg-neutral-900/60 p-3 text-xs text-neutral-600 dark:text-neutral-400">
              <p className="font-bold text-neutral-900 dark:text-white">
                {product?.name}
              </p>
              <p className="mt-0.5">
                {copy.currentLabel}{" "}
                <span className="font-bold text-indigo-500">
                  {product?.stock ?? 0} units
                </span>
              </p>
            </div>

            <FormInput
              name="quantity"
              label="Adjustment (+ to add, - to deduct)"
              type="number"
              placeholder={copy.quantityPlaceholder}
              required
            />

            <FormTextarea
              name="description"
              label={copy.noteLabel}
              placeholder={copy.notePlaceholder}
            />

            <DialogFooter className="mt-6 flex flex-row items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="rounded-xl text-xs h-9 px-4 font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isPending}
                className="rounded-xl text-xs h-9 px-4 font-bold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 shadow-xs"
              >
                {isPending ? "Applying..." : "Apply Adjustment"}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
