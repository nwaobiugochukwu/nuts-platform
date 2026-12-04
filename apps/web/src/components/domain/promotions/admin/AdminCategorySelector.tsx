"use client";

import type { CategoryResponseDto } from "@/api/dto/category";
import { Check, FolderTree, Search, X } from "lucide-react";
import { useMemo, useState } from "react";

export function AdminCategorySelector({
  categories,
  selectedCategoryIds,
  onChange,
}: {
  categories: CategoryResponseDto[];
  selectedCategoryIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [isOpen, setIsOpen] = useState(false);

  const flatList = useMemo(() => {
    const list: { id: string; name: string; path: string }[] = [];
    const traverse = (nodes: CategoryResponseDto[], prefix = "") => {
      if (!Array.isArray(nodes)) return;
      for (const node of nodes) {
        if (node.status === "ARCHIVED" || node.isActive === false) continue;
        const currentPath = prefix ? `${prefix} › ${node.name}` : node.name;
        list.push({ id: node.id, name: node.name, path: currentPath });
        const children = node.children || node.subCategories || [];
        if (Array.isArray(children) && children.length > 0) {
          traverse(children, currentPath);
        }
      }
    };
    traverse(categories);
    return list;
  }, [categories]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return flatList;
    return flatList.filter((item) =>
      item.path.toLowerCase().includes(q) || item.name.toLowerCase().includes(q)
    );
  }, [flatList, search]);

  const selectedItems = useMemo(
    () => flatList.filter((c) => selectedCategoryIds.includes(c.id)),
    [flatList, selectedCategoryIds]
  );

  const toggleCategory = (id: string) => {
    if (selectedCategoryIds.includes(id)) {
      onChange(selectedCategoryIds.filter((item) => item !== id));
    } else {
      onChange([...selectedCategoryIds, id]);
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-border/80 bg-neutral-50/70 p-3.5 dark:bg-neutral-900/50">
      <div className="flex items-center justify-between">
        <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
          <FolderTree className="h-3.5 w-3.5" />
          Restricted Categories (Optional)
        </label>
        {selectedCategoryIds.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[11px] font-medium text-rose-500 hover:underline"
          >
            Clear all ({selectedCategoryIds.length})
          </button>
        )}
      </div>

      <p className="text-[11px] text-muted-foreground">
        If any categories are chosen, this discount will strictly apply ONLY to items in those categories. Leave empty to allow all categories across the platform.
      </p>

      {selectedItems.length > 0 && (
        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pt-1">
          {selectedItems.map((cat) => (
            <span
              key={cat.id}
              className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary border border-primary/20"
            >
              <span className="truncate max-w-[130px] sm:max-w-[200px]" title={cat.path}>{cat.name}</span>
              <button
                type="button"
                onClick={() => toggleCategory(cat.id)}
                className="hover:text-rose-500 focus:outline-none shrink-0"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="relative">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              if (!isOpen) setIsOpen(true);
            }}
            onFocus={() => setIsOpen(true)}
            placeholder="Search categories to select..."
            className="w-full rounded-lg border border-border bg-background pl-8 pr-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>

        {isOpen && (
          <div className="absolute z-50 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-border bg-popover shadow-md p-1">
            <div className="flex items-center justify-between px-2 py-1 border-b border-border/50 text-[11px] text-muted-foreground">
              <span>{filtered.length} categories found</span>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="text-primary hover:underline font-medium"
              >
                Done
              </button>
            </div>
            {filtered.length === 0 ? (
              <div className="p-3 text-center text-xs text-muted-foreground">
                No matching categories found
              </div>
            ) : (
              <div className="py-1">
                {filtered.map((cat) => {
                  const isSelected = selectedCategoryIds.includes(cat.id);
                  return (
                    <div
                      key={cat.id}
                      onClick={() => toggleCategory(cat.id)}
                      className={`flex items-center justify-between px-2.5 py-1.5 rounded text-xs cursor-pointer select-none transition-colors ${
                        isSelected
                          ? "bg-primary/15 text-primary font-medium"
                          : "hover:bg-accent text-foreground"
                      }`}
                    >
                      <span className="truncate pr-2">{cat.path}</span>
                      {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
