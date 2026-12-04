"use client";

import type { CategoryResponseDto } from "@/api/dto/category";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RemoteImage } from "@/components/ui/RemoteImage";
import Link from "@/components/navigation/AppLink";
import { ChevronRight, FolderTree, Package, Pencil } from "lucide-react";

interface CategoryDetailDialogProps {
  category: CategoryResponseDto | null;
  onClose: () => void;
  onEdit: (category: CategoryResponseDto) => void;
}

/** A read-only summary of one category: its path, status, counts and a way into its products. */
export function CategoryDetailDialog({ category, onClose, onEdit }: CategoryDetailDialogProps) {
  return (
  <Dialog
    open={Boolean(category)}
    onOpenChange={(v) => !v && onClose()}
  >
    <DialogContent className="max-w-md rounded-3xl p-6">
      <DialogHeader>
        <DialogTitle className="text-base font-semibold flex items-center justify-between">
          <span>Category Details</span>
        </DialogTitle>
      </DialogHeader>

      {category && (
        <div className="space-y-4 py-2 text-xs">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
              {!category.parentId ? (
                category.imageUrl ? (
                  <RemoteImage src={category.imageUrl} alt={category.name} className="h-6 w-6 object-contain" />
                ) : (
                  <span className="text-base font-bold text-foreground">{category.name.charAt(0)}</span>
                )
              ) : (
                <FolderTree className="h-6 w-6 text-muted-foreground" />
              )}
            </div>
            <div>
              <h4 className="text-sm font-bold text-foreground">
                {category.name}
              </h4>
              <p className="font-mono text-xs text-muted-foreground">
                /{category.path || category.slug}
              </p>
            </div>
          </div>

          {category.breadcrumbs && category.breadcrumbs.length > 0 && (
            <div className="space-y-1">
              <span className="font-semibold text-muted-foreground">Hierarchy Trail:</span>
              <div className="flex items-center gap-1 flex-wrap">
                {category.breadcrumbs.map((crumb, idx) => (
                  <span key={crumb.id} className="flex items-center gap-1">
                    <span className="bg-secondary px-2 py-0.5 rounded-md font-semibold text-foreground">
                      {crumb.name}
                    </span>
                    {idx < category.breadcrumbs!.length - 1 && (
                      <ChevronRight className="h-3 w-3 text-muted-foreground" />
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 rounded-xl bg-secondary/40 p-3">
            <div>
              <span className="text-[11px] text-muted-foreground">Status</span>
              <p className="font-bold text-foreground">
                {category.status || (category.isActive ? "ACTIVE" : "INACTIVE")}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-muted-foreground">Direct Products</span>
              <p className="font-bold text-foreground">
                {category.productCount ?? 0}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-muted-foreground">Sort Order</span>
              <p className="font-bold text-foreground">
                {category.sortOrder ?? 0}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-muted-foreground">Direct Children</span>
              <p className="font-bold text-foreground">
                {(category.children || category.subCategories || []).length}
              </p>
            </div>
          </div>

          {category.description && (
            <div className="space-y-1">
              <span className="font-semibold text-muted-foreground">Description:</span>
              <p className="text-muted-foreground">{category.description}</p>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-border/40">
            <Link
              href={`/admin/product?categoryId=${category.id}`}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
            >
              <Package className="h-4 w-4" />
              View Assigned Products
            </Link>

            <Button
              size="sm"
              variant="outline"
              onClick={() => onEdit(category)}
              className="rounded-xl text-xs h-8"
            >
              <Pencil className="h-3 w-3 mr-1" /> Edit Node
            </Button>
          </div>
        </div>
      )}
    </DialogContent>
  </Dialog>
  );
}
