"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { FlatAdminCategory } from "@/lib/admin-category-tree";
import { ArrowRightLeft } from "lucide-react";

interface MoveCategoryDialogProps {
  target: FlatAdminCategory | null;
  newParentId: string;
  onNewParentChange: (id: string) => void;
  /** The places it may go: never itself or one of its descendants (that would make a loop). */
  options: Array<{ value: string; label: string }>;
  pending: boolean;
  onClose: () => void;
  /** `targetParentId` is null when the category becomes a top-level one. */
  onConfirm: (id: string, targetParentId: string | null) => void;
}

/** Choose a new parent for a category. It only asks; the page performs the move. */
export function MoveCategoryDialog({
  target,
  newParentId,
  onNewParentChange,
  options,
  pending,
  onClose,
  onConfirm,
}: MoveCategoryDialogProps) {
  return (
  <Dialog
    open={Boolean(target)}
    onOpenChange={(v) => !v && onClose()}
  >
    <DialogContent mobile="center" className="max-w-md rounded-3xl p-6">
      <DialogHeader>
        <DialogTitle className="text-base font-semibold flex items-center gap-2">
          <ArrowRightLeft className="h-4 w-4 text-sky-500" />
          Move Category: {target?.name}
        </DialogTitle>
      </DialogHeader>

      <div className="space-y-4 py-2 text-xs">
        <div className="rounded-xl bg-secondary/50 p-3 space-y-1">
          <span className="font-semibold text-muted-foreground">Current Hierarchy Path:</span>
          <p className="font-bold text-foreground">{target?.fullPath}</p>
        </div>

        <div className="space-y-1">
          <label className="font-semibold text-foreground">Select New Parent Node:</label>
          <select
            id="category-new-parent-select"
            name="newParentId"
            aria-label="Select new parent node"
            value={newParentId}
            onChange={(e) => onNewParentChange(e.target.value)}
            className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary shadow-2xs"
          >
            {options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-muted-foreground">
            Descendants and the category itself cannot be chosen to prevent circular dependencies.
          </p>
        </div>
      </div>

      <DialogFooter className="mt-4 flex items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          className="rounded-xl text-xs h-9 px-4"
        >
          Cancel
        </Button>
        <Button
          type="button"
          disabled={pending}
          onClick={() => {
            if (target) {
              onConfirm(target.id, newParentId === "none" ? null : newParentId);
            }
          }}
          className="rounded-xl text-xs h-9 px-4 font-semibold bg-sky-600 hover:bg-sky-700 text-white shadow-xs"
        >
          {pending ? "Moving..." : "Confirm Move"}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
  );
}
