"use client";

import type { CategoryResponseDto } from "@/api/dto/category";
import { CategoryPicker } from "@/components/form/CategoryPicker";
import { FormInput } from "@/components/form/FormInput";
import { FormTextarea } from "@/components/form/FormTextarea";
import { ImageUpload } from "@/components/form/ImageUpload";
import {
  ProductVariantBuilder,
  type ProductVariantItem,
} from "@/components/domain/product/ProductVariantBuilder";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Layers } from "lucide-react";
import { FormProvider, useWatch, type UseFormReturn } from "react-hook-form";
import type { ProductFormData, VendorProduct } from "./vendor-product.model";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after the dialog closes, so the page can forget which product was being edited. */
  onClosed: () => void;
  editingProduct: VendorProduct | null;
  methods: UseFormReturn<ProductFormData>;
  categories: CategoryResponseDto[];
  variantsList: ProductVariantItem[];
  onVariantsChange: (variants: ProductVariantItem[]) => void;
  isSaving: boolean;
  onCreate: (values: ProductFormData) => void;
  onUpdate: (id: string, values: ProductFormData) => void;
}

/** The create / edit product listing dialog. */
export function VendorProductFormDialog({
  open,
  onOpenChange,
  onClosed,
  editingProduct,
  methods,
  categories,
  variantsList,
  onVariantsChange,
  isSaving,
  onCreate,
  onUpdate,
}: Props) {
  const hasVariants = useWatch({ control: methods.control, name: "hasVariants" });
  const isEditing = Boolean(editingProduct);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) onClosed();
      }}
    >
      <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto rounded-3xl p-6 sm:p-8">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold">
            {isEditing ? `Edit: ${editingProduct?.name}` : "Create New Product Listing"}
          </DialogTitle>
        </DialogHeader>

        <FormProvider {...methods}>
          <form
            onSubmit={methods.handleSubmit((values) =>
              editingProduct
                ? onUpdate(editingProduct.id, values)
                : onCreate(values)
            )}
            className="space-y-4 pt-2"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormInput
                name="name"
                label="Product Title"
                placeholder="e.g. Handmade Ceramic Mug"
                required
              />
              <FormInput
                name="sku"
                label="SKU Identifier"
                placeholder="e.g. HCM-001"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormInput
                name="price"
                label="Retail Price (NGN)"
                type="number"
                placeholder="8500"
                required
              />
              {!hasVariants && !isEditing && (
                <FormInput
                  name="stock"
                  label="Initial Stock Quantity"
                  type="number"
                  placeholder="20"
                />
              )}
            </div>

            {/* Variants toggle */}
            <div className="rounded-2xl border border-border/80 bg-secondary/30 p-3.5 flex items-center justify-between">
              <div>
                <label htmlFor="hasVariants" className="text-xs font-bold text-foreground cursor-pointer flex items-center gap-1.5">
                  <Layers className="h-3.5 w-3.5 text-primary" />
                  Product Has Multiple Variants
                </label>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Enable if this item has different sizes, colors, or materials with individual stock and photos.
                </p>
              </div>
              <input
                id="hasVariants"
                name="hasVariants"
                type="checkbox"
                checked={Boolean(hasVariants)}
                onChange={(e) => {
                  const checked = e.target.checked;
                  methods.setValue("hasVariants", checked, { shouldDirty: true });
                  if (checked && variantsList.length === 0) {
                    onVariantsChange([
                      {
                        options: [{ name: "Size", value: "Standard" }],
                        stock: 10,
                        images: [],
                      },
                    ]);
                  }
                }}
                className="h-4 w-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
              />
            </div>

            {/* Variant builder section */}
            {hasVariants && (
              <ProductVariantBuilder
                authRole="vendor"
                variants={variantsList}
                onChange={onVariantsChange}
              />
            )}

            <CategoryPicker categories={categories} />

            <ImageUpload
              authRole="vendor"
              name="imageUrls"
              label="Product Images (up to 6)"
              aspectHint="square or portrait"
              maxImages={6}
            />

            <FormTextarea
              name="description"
              label="Product Description"
              placeholder="Share material composition, sizing, specifications, or care tips..."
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
                disabled={isSaving}
                className="rounded-xl text-xs h-9 px-4 font-bold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 shadow-xs"
              >
                {isSaving
                  ? isEditing
                    ? "Updating..."
                    : "Listing..."
                  : isEditing
                    ? "Save Listing"
                    : "Publish Product"}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
