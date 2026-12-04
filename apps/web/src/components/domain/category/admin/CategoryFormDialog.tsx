"use client";

import type { CategoryResponseDto } from "@/api/dto/category";
import { FormInput } from "@/components/form/FormInput";
import { FormSelect } from "@/components/form/FormSelect";
import { FormTextarea } from "@/components/form/FormTextarea";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FolderTree } from "lucide-react";
import { FormProvider, type UseFormReturn } from "react-hook-form";
import type { CategoryFormData } from "./category-form.schema";

interface CategoryFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The category being edited, or null when creating a new one. */
  editingCategory: CategoryResponseDto | null;
  methods: UseFormReturn<CategoryFormData>;
  parentOptions: Array<{ value: string; label: string }>;
  /** The parent chosen in the form; only root categories take an icon. */
  selectedParentId: string | undefined;
  saving: boolean;
  onSubmit: (data: CategoryFormData) => void;
}

/** The create and edit form for a category. The page owns the form state and does the saving. */
export function CategoryFormDialog({
  open,
  onOpenChange,
  editingCategory,
  methods,
  parentOptions,
  selectedParentId,
  saving,
  onSubmit,
}: CategoryFormDialogProps) {
  return (
  <Dialog
    open={open}
    onOpenChange={onOpenChange}
  >
    <DialogContent className="max-w-lg rounded-3xl p-6 sm:p-8">
      <DialogHeader>
        <DialogTitle className="text-lg font-semibold">
          {editingCategory
            ? `Edit Category: ${editingCategory.name}`
            : "Create Category Node"}
        </DialogTitle>
      </DialogHeader>

      <FormProvider {...methods}>
        <form
          onSubmit={methods.handleSubmit(onSubmit)}
          className="space-y-4 pt-2"
        >
          <div className="space-y-1">
            <FormSelect
              name="parentId"
              label="Parent Category Node"
              options={parentOptions}
            />
            <p className="text-xs text-muted-foreground">
              Select &quot;None&quot; for root departments, or select an existing parent category.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormInput
              name="name"
              label="Category Name"
              placeholder="e.g. Android Phones"
              required
            />
            <FormInput
              name="slug"
              label="URL Slug (Optional)"
              placeholder="e.g. android-phones"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormSelect
              name="status"
              label="Lifecycle Status"
              options={[
                { value: "ACTIVE", label: "ACTIVE (Visible & Selectable)" },
                { value: "INACTIVE", label: "INACTIVE (Hidden)" },
                { value: "ARCHIVED", label: "ARCHIVED (Historical Only)" },
              ]}
              required
            />
            <FormInput
              name="sortOrder"
              label="Display Sort Order"
              type="number"
              placeholder="0"
            />
          </div>

          {(!selectedParentId || selectedParentId === "none") ? (
            <FormInput
              name="imageUrl"
              label="Root Department SVG Icon URL"
              placeholder="https://.../icon.svg"
            />
          ) : (
            <div className="rounded-2xl border border-dashed border-border bg-secondary/30 p-3.5 text-xs text-muted-foreground flex items-start gap-2.5">
              <FolderTree className="h-4 w-4 text-primary shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-foreground">Iconography is scoped to Root Categories</p>
                <p className="mt-0.5 text-[11px] leading-relaxed">
                  Subcategories render as clean, stress-free navigation pills across the storefront and do not use icons or images.
                </p>
              </div>
            </div>
          )}

          <FormTextarea
            name="description"
            label="Description"
            placeholder="Category description for customer discovery and SEO..."
          />

          <DialogFooter className="mt-6 flex flex-row items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="rounded-xl text-xs h-9 px-4 font-medium"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="rounded-xl text-xs h-9 px-4 font-semibold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 shadow-xs"
            >
              {saving
                ? "Saving..."
                : editingCategory
                ? "Update Category"
                : "Create Category"}
            </Button>
          </DialogFooter>
        </form>
      </FormProvider>
    </DialogContent>
  </Dialog>
  );
}
