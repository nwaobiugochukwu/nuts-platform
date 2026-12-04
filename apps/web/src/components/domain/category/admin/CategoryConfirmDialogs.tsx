"use client";

import { ConfirmDialog } from "@/components/modal/ConfirmDialog";
import type { FlatAdminCategory } from "@/lib/admin-category-tree";
import { AlertTriangle } from "lucide-react";

interface TargetDialog<T> {
  target: T | null;
  onClose: () => void;
  pending: boolean;
  onConfirm: (target: T) => void;
}

type NamedTarget = { id: string; name: string };

interface CategoryConfirmDialogsProps {
  archive: Omit<TargetDialog<FlatAdminCategory>, "onConfirm"> & { onConfirm: (id: string) => void };
  hardDelete: Omit<TargetDialog<FlatAdminCategory>, "onConfirm"> & { onConfirm: (id: string) => void };
  purge: { open: boolean; onOpenChange: (open: boolean) => void; pending: boolean; onConfirm: () => void };
  restore: Omit<TargetDialog<NamedTarget>, "onConfirm"> & { onConfirm: (id: string) => void };
  statusToggle: TargetDialog<NamedTarget & { activate: boolean }>;
}

/** The yes/no questions an admin is asked before changing the category tree. Each one only asks; the page does the work. */
export function CategoryConfirmDialogs({
  archive,
  hardDelete,
  purge,
  restore,
  statusToggle,
}: CategoryConfirmDialogsProps) {
  return (
    <>
  {/* ARCHIVE CATEGORY CONFIRMATION MODAL */}
  <ConfirmDialog
    open={Boolean(archive.target)}
    onOpenChange={(v) => !v && archive.onClose()}
    title="Archive Category"
    description={
      <div className="space-y-2 text-xs text-foreground">
        <p>
          Are you sure you want to archive <strong>&quot;{archive.target?.name}&quot;</strong>?
        </p>
        <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 space-y-1.5 text-amber-800 dark:text-amber-300">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Consequence Summary</span>
          </div>
          <ul className="list-disc list-inside space-y-0.5 text-[11px]">
            <li>
              Contains <strong>{archive.target?.productCount}</strong> assigned products
            </li>
            <li>
              Contains <strong>{archive.target?.childrenCount}</strong> child subcategories
            </li>
            <li>Existing product relationships and historical orders remain intact</li>
            <li>New product creations cannot be assigned to this category</li>
          </ul>
        </div>
      </div>
    }
    confirmText="Archive Category"
    variant="destructive"
    isLoading={archive.pending}
    onConfirm={() => archive.target && archive.onConfirm(archive.target.id)}
  />

  {/* HARD DELETE CONFIRMATION MODAL */}
  <ConfirmDialog
    open={Boolean(hardDelete.target)}
    onOpenChange={(v) => !v && hardDelete.onClose()}
    title="Permanently Delete Category"
    description={
      <div className="space-y-2 text-xs">
        <p>
          Are you sure you want to irreversibly delete{" "}
          <strong>&quot;{hardDelete.target?.name}&quot;</strong>?
        </p>
        <p className="text-muted-foreground text-[11px]">
          Categories containing child categories or assigned products cannot be hard-deleted.
          If this category contains products, please archive it instead.
        </p>
      </div>
    }
    confirmText="Delete Permanently"
    variant="destructive"
    isLoading={hardDelete.pending}
    onConfirm={() => hardDelete.target && hardDelete.onConfirm(hardDelete.target.id)}
  />

  {/* CONFIRM PURGE REDIS CACHE DIALOG */}
  <ConfirmDialog
    open={purge.open}
    onOpenChange={purge.onOpenChange}
    title="Purge Category Cache"
    description="Are you sure you want to invalidate all cached category hierarchies in Redis? The system will reload fresh canonical trees from the primary database on the next query."
    confirmText="Purge Cache"
    variant="warning"
    isLoading={purge.pending}
    onConfirm={purge.onConfirm}
  />

  {/* CONFIRM RESTORE CATEGORY DIALOG */}
  <ConfirmDialog
    open={Boolean(restore.target)}
    onOpenChange={(v) => !v && restore.onClose()}
    title="Restore Category"
    description={
      <>
        Are you sure you want to restore archived category <strong>&quot;{restore.target?.name}&quot;</strong>? It will return to active taxonomy and become available for product assignments.
      </>
    }
    confirmText="Restore Category"
    variant="default"
    isLoading={restore.pending}
    onConfirm={() => restore.target && restore.onConfirm(restore.target.id)}
  />

  {/* CONFIRM TOGGLE CATEGORY STATUS DIALOG */}
  <ConfirmDialog
    open={Boolean(statusToggle.target)}
    onOpenChange={(v) => !v && statusToggle.onClose()}
    title={statusToggle.target?.activate ? "Activate Category" : "Deactivate Category"}
    description={
      statusToggle.target?.activate ? (
        <>
          Are you sure you want to activate category <strong>&quot;{statusToggle.target?.name}&quot;</strong>? It will become visible in marketplace navigation menus.
        </>
      ) : (
        <>
          Are you sure you want to deactivate category <strong>&quot;{statusToggle.target?.name}&quot;</strong>? It will be hidden from customer navigation and storefront browsing.
        </>
      )
    }
    confirmText={statusToggle.target?.activate ? "Activate Category" : "Deactivate Category"}
    variant={statusToggle.target?.activate ? "default" : "warning"}
    isLoading={statusToggle.pending}
    onConfirm={() => statusToggle.target && statusToggle.onConfirm(statusToggle.target)}
  />
    </>
  );
}
