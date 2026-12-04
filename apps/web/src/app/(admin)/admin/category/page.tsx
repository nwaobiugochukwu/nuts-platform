"use client";

import { RemoteImage } from "@/components/ui/RemoteImage";
import { zodResolver } from "@/lib/zod-resolver";
import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import { useCallback,useMemo,useState } from "react";
import { useForm,useWatch } from "react-hook-form";

import { adminCategoryService,adminSystemService } from "@/api";
import type { CreateCategoryPayload, UpdateCategoryPayload } from "@/api/services/category";
import type { CategoryResponseDto } from "@/api/dto/category";
import { DataTable,type Column } from "@/components/data/DataTable";
import { CategoryConfirmDialogs } from "@/components/domain/category/admin/CategoryConfirmDialogs";
import { CategoryFormDialog } from "@/components/domain/category/admin/CategoryFormDialog";
import { CategoryDetailDialog } from "@/components/domain/category/admin/CategoryDetailDialog";
import { MoveCategoryDialog } from "@/components/domain/category/admin/MoveCategoryDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { queryKey } from "@/lib/query-key";
import { getApiErrorMessage } from "@/lib/api-error";
import { flattenTree, type FlatAdminCategory } from "@/lib/admin-category-tree";
import { createCategorySchema, type CategoryFormData } from "@/components/domain/category/admin/category-form.schema";
import {
Archive,
ArrowRightLeft,
CheckCircle2,
ChevronDown,
ChevronRight,
Eye,
FolderTree,
ListTree,
Package,
Pencil,
Plus,
RefreshCw,
RotateCcw,
Search,
Table as TableIcon,
Trash2,
XCircle,
MoreHorizontal,
} from "lucide-react";
import Link from "@/components/navigation/AppLink";
import { toast } from "sonner";

export default function AdminCategoryPage() {
  const [openForm, setOpenForm] = useState(false);
  const [editingCategory, setEditingCategory] = useState<CategoryResponseDto | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<CategoryResponseDto | null>(null);
  const [moveTarget, setMoveTarget] = useState<FlatAdminCategory | null>(null);
  const [newParentId, setNewParentId] = useState<string>("none");
  const [archiveTarget, setArchiveTarget] = useState<FlatAdminCategory | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FlatAdminCategory | null>(null);
  const [showPurgeConfirm, setShowPurgeConfirm] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<{ id: string; name: string } | null>(null);
  const [statusToggleTarget, setStatusToggleTarget] = useState<{
    id: string;
    name: string;
    activate: boolean;
  } | null>(null);
  const [viewMode, setViewMode] = useState<"tree" | "table">("tree");
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({});
  // Phones: which tree row has its action bar open.
  const [actionsOpenFor, setActionsOpenFor] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const qc = useQueryClient();

  const { data: rawTree, isLoading, isFetching } = useQuery({
    queryKey: [...queryKey.admin.category, "includeArchived"],
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 10,
    queryFn: async () => {
      const res = await adminCategoryService.get({ includeArchived: true });
      return res.data;
    },
  });

  const flatCategories = useMemo(
    () => (rawTree ? flattenTree(rawTree) : []),
    [rawTree]
  );

  const methods = useForm<CategoryFormData>({
    resolver: zodResolver(createCategorySchema),
    defaultValues: {
      name: "",
      slug: "",
      parentId: "none",
      description: "",
      imageUrl: "",
      status: "ACTIVE",
      sortOrder: 0,
    },
  });
  const selectedParentId = useWatch({ control: methods.control, name: "parentId" });

  const refreshCategories = () => {
    qc.invalidateQueries({ queryKey: queryKey.admin.category });
    qc.invalidateQueries({ queryKey: queryKey.category.list() });
  };

  const purgeCacheMutation = useMutation({
    mutationFn: () => adminSystemService.clearCategoryCache(),
    onSuccess: (res) => {
      toast.success(res?.data?.message || "Category cache successfully invalidated");
      refreshCategories();
      setShowPurgeConfirm(false);
    },
    onError: () => toast.error("Failed to clear category cache"),
  });

  const createMutation = useMutation({
    mutationFn: (values: CategoryFormData) => {
      const payload: CreateCategoryPayload = {
        name: values.name.trim(),
        status: values.status,
        sortOrder: values.sortOrder,
      };
      if (values.slug?.trim()) payload.slug = values.slug.trim();
      if (values.parentId && values.parentId !== "none") {
        payload.parentId = values.parentId;
        payload.imageUrl = null; // Subcategories strictly do not have icons or images
      } else {
        payload.imageUrl = values.imageUrl?.trim() || null;
      }
      return adminCategoryService.create(payload);
    },
    onSuccess: () => {
      toast.success("Category node created successfully!");
      refreshCategories();
      setOpenForm(false);
      methods.reset();
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to create category")),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      values,
    }: {
      id: string;
      values: CategoryFormData;
    }) => {
      const payload: UpdateCategoryPayload = {
        name: values.name.trim(),
        status: values.status,
        sortOrder: values.sortOrder,
      };
      const isRoot = !values.parentId || values.parentId === "none";
      payload.parentId = isRoot ? null : values.parentId;
      payload.description = values.description?.trim() || null;
      payload.imageUrl = isRoot ? (values.imageUrl?.trim() || null) : null;
      return adminCategoryService.update(id, payload);
    },
    onSuccess: () => {
      toast.success("Category updated successfully!");
      refreshCategories();
      setOpenForm(false);
      setEditingCategory(null);
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to update category")),
  });

  const moveMutation = useMutation({
    mutationFn: ({
      id,
      targetParentId,
    }: {
      id: string;
      targetParentId: string | null;
    }) => adminCategoryService.move(id, targetParentId),
    onSuccess: () => {
      toast.success("Category moved successfully!");
      refreshCategories();
      setMoveTarget(null);
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to move category")),
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({ id, activate }: { id: string; activate: boolean }) =>
      adminCategoryService.setActive(id, activate),
    onSuccess: () => {
      toast.success("Category status updated!");
      refreshCategories();
      setStatusToggleTarget(null);
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to update status")),
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => adminCategoryService.archive(id),
    onSuccess: () => {
      toast.success("Category successfully archived!");
      refreshCategories();
      setArchiveTarget(null);
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to archive category")),
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) => adminCategoryService.restore(id),
    onSuccess: () => {
      toast.success("Category successfully restored!");
      refreshCategories();
      setRestoreTarget(null);
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to restore category")),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => adminCategoryService.delete(id),
    onSuccess: () => {
      toast.success("Category permanently deleted!");
      refreshCategories();
      setDeleteTarget(null);
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to delete category")),
  });

  const openCreate = (initialParentId?: string) => {
    setEditingCategory(null);
    methods.reset({
      name: "",
      slug: "",
      parentId: initialParentId ?? "none",
      description: "",
      imageUrl: "",
      status: "ACTIVE",
      sortOrder: 0,
    });
    setOpenForm(true);
  };

  const openEdit = (cat: CategoryResponseDto) => {
    setEditingCategory(cat);
    methods.reset({
      name: cat.name,
      slug: cat.slug,
      parentId: cat.parentId ?? "none",
      description: cat.description ?? "",
      imageUrl: cat.imageUrl ?? "",
      status: cat.status || (cat.isActive ? "ACTIVE" : "INACTIVE"),
      sortOrder: cat.sortOrder ?? 0,
    });
    setOpenForm(true);
  };

  const toggleNodeExpanded = (id: string) => {
    setExpandedNodes((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const expandAll = () => {
    const all: Record<string, boolean> = {};
    for (const c of flatCategories) all[c.id] = true;
    setExpandedNodes(all);
  };

  const collapseAll = () => {
    setExpandedNodes({});
  };

  // Helper to determine if a node is descendant of target category (for Move dialog)
  const isDescendant = useCallback((nodeId: string, potentialAncestorId: string): boolean => {
    let current = flatCategories.find((c) => c.id === nodeId);
    while (current && current.parentId) {
      if (current.parentId === potentialAncestorId) return true;
      current = flatCategories.find((c) => c.id === current?.parentId);
    }
    return false;
  }, [flatCategories]);

  const parentOptions = useMemo(() => {
    return [
      { value: "none", label: "None (Root Category)" },
      ...flatCategories
        .filter(
          (c) =>
            (!editingCategory || c.id !== editingCategory.id) &&
            c.status !== "ARCHIVED"
        )
        .map((c) => ({
          value: c.id,
          label: c.fullPath,
        })),
    ];
  }, [flatCategories, editingCategory]);

  const moveParentOptions = useMemo(() => {
    if (!moveTarget) return [];
    return [
      { value: "none", label: "None (Root Level)" },
      ...flatCategories
        .filter(
          (c) =>
            c.id !== moveTarget.id &&
            !isDescendant(c.id, moveTarget.id) &&
            c.status !== "ARCHIVED"
        )
        .map((c) => ({
          value: c.id,
          label: `${c.fullPath}`,
        })),
    ];
  }, [flatCategories, moveTarget, isDescendant]);

  const filteredFlatCategories = useMemo(() => {
    return flatCategories.filter((c) => {
      const matchesSearch =
        search === "" ||
        `${c.name} ${c.slug} ${c.fullPath}`
          .toLowerCase()
          .includes(search.toLowerCase());

      const matchesStatus =
        statusFilter === "ALL" ||
        (statusFilter === "ACTIVE" && c.status === "ACTIVE") ||
        (statusFilter === "INACTIVE" && c.status === "INACTIVE") ||
        (statusFilter === "ARCHIVED" && c.status === "ARCHIVED");

      return matchesSearch && matchesStatus;
    });
  }, [flatCategories, search, statusFilter]);

  const filteredTree = useMemo(() => {
    if (!rawTree) return [];
    const term = search.trim().toLowerCase();
    if (!term && statusFilter === "ALL") return rawTree;

    function filterNodes(nodes: CategoryResponseDto[]): CategoryResponseDto[] {
      const kept: CategoryResponseDto[] = [];
      for (const node of nodes) {
        const children = node.children || node.subCategories || [];
        const filteredChildren = filterNodes(children);

        const matchesSearch =
          !term ||
          `${node.name} ${node.slug} ${node.path || ""}`.toLowerCase().includes(term);

        const nodeStatus = node.status || (node.isActive ? "ACTIVE" : "INACTIVE");
        const matchesStatus =
          statusFilter === "ALL" || nodeStatus === statusFilter;

        if ((matchesSearch && matchesStatus) || filteredChildren.length > 0) {
          kept.push({
            ...node,
            children: filteredChildren,
            subCategories: filteredChildren,
          });
        }
      }
      return kept;
    }

    return filterNodes(rawTree);
  }, [rawTree, search, statusFilter]);


  const columns: Column<FlatAdminCategory>[] = [
    {
      key: "name",
      header: "Category & Path",
      render: (r) => (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
            {r.depth === 0 ? (
              r.imageUrl ? (
                <RemoteImage src={r.imageUrl} alt={r.name} className="h-5 w-5 object-contain" />
              ) : (
                <span className="text-xs font-bold">{r.name.charAt(0)}</span>
              )
            ) : (
              <FolderTree className="h-4 w-4 text-neutral-400" />
            )}
          </div>
          <div className="flex flex-col min-w-0">
            <button
              type="button"
              onClick={() => setSelectedDetail(r.node)}
              className="text-sm font-semibold text-neutral-900 dark:text-white hover:underline text-left truncate"
            >
              {r.name}
            </button>
            <span className="text-xs font-mono text-neutral-400 truncate">
              {r.fullPath}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: "slug",
      header: "Slug / Path",
      render: (r) => (
        <span className="font-mono text-xs text-neutral-600 dark:text-neutral-400">
          /{r.path || r.slug}
        </span>
      ),
    },
    {
      key: "depth",
      header: "Depth",
      render: (r) => (
        <Badge variant={r.depth === 0 ? "default" : "outline"} className="text-xs">
          {r.depth === 0 ? "Root (Level 0)" : `Child (Depth ${r.depth})`}
        </Badge>
      ),
    },
    {
      key: "productCount",
      header: "Products",
      render: (r) => (
        <Link
          href={`/admin/product?categoryId=${r.id}`}
          className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-primary transition-colors"
        >
          <Package className="h-3.5 w-3.5" />
          <span>{r.productCount}</span>
        </Link>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (r) => {
        if (r.status === "ARCHIVED") {
          return <Badge variant="destructive">Archived</Badge>;
        }
        return r.status === "ACTIVE" ? (
          <Badge variant="success">Active</Badge>
        ) : (
          <Badge variant="muted">Inactive</Badge>
        );
      },
    },
    {
      key: "actions",
      header: "Actions",
      render: (r) => (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            title="View Details"
            onClick={() => setSelectedDetail(r.node)}
            className="h-8 w-8 p-0 rounded-lg text-neutral-500 hover:text-foreground"
          >
            <Eye className="h-3.5 w-3.5" />
          </Button>

          <Button
            variant="ghost"
            size="sm"
            title="Add Child Category"
            onClick={() => openCreate(r.id)}
            className="h-8 w-8 p-0 rounded-lg text-neutral-500 hover:text-foreground"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>

          <Button
            variant="ghost"
            size="sm"
            title="Edit category"
            onClick={() => openEdit(r.node)}
            className="h-8 w-8 p-0 rounded-lg"
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>

          <Button
            variant="ghost"
            size="sm"
            title="Move category in tree"
            onClick={() => {
              setMoveTarget(r);
              setNewParentId(r.parentId ?? "none");
            }}
            className="h-8 w-8 p-0 rounded-lg text-sky-500 hover:text-sky-600"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
          </Button>

          {r.status === "ARCHIVED" ? (
            <Button
              variant="ghost"
              size="sm"
              title="Restore archived category"
              onClick={() => setRestoreTarget({ id: r.id, name: r.name })}
              className="h-8 w-8 p-0 rounded-lg text-emerald-500 hover:text-emerald-600"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                title={r.status === "ACTIVE" ? "Deactivate category" : "Activate category"}
                className={`h-8 w-8 p-0 rounded-lg ${
                  r.status === "ACTIVE"
                    ? "text-amber-500 hover:text-amber-600"
                    : "text-emerald-500 hover:text-emerald-600"
                }`}
                onClick={() =>
                  setStatusToggleTarget({
                    id: r.id,
                    name: r.name,
                    activate: r.status !== "ACTIVE",
                  })
                }
              >
                {r.status === "ACTIVE" ? (
                  <XCircle className="h-3.5 w-3.5" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
              </Button>

              <Button
                variant="ghost"
                size="sm"
                title="Archive category"
                onClick={() => setArchiveTarget(r)}
                className="h-8 w-8 p-0 rounded-lg text-amber-600 hover:text-amber-700"
              >
                <Archive className="h-3.5 w-3.5" />
              </Button>
            </>
          )}

          <Button
            variant="ghost"
            size="sm"
            title="Permanently delete category (empty leaf only)"
            className="h-8 w-8 p-0 rounded-lg text-rose-500 hover:bg-rose-500/10 hover:text-rose-600"
            onClick={() => setDeleteTarget(r)}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  // Recursive Tree Node Renderer
  const renderTreeNode = (node: CategoryResponseDto, depth = 0) => {
    const isSearchActive = Boolean(search.trim() || statusFilter !== "ALL");
    const isExpanded = isSearchActive || (expandedNodes[node.id] ?? depth < 1);
    const children = node.children || node.subCategories || [];
    const hasChildren = children.length > 0;
    const isArchived = node.status === "ARCHIVED";

    return (
      <div key={node.id} className="select-none">
        <div
          className={`group flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-xl px-2 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-800/60 transition-colors sm:px-3 ${
            depth > 0 ? "ml-3 border-l border-neutral-200 dark:border-neutral-800 sm:ml-6" : ""
          } ${isArchived ? "opacity-60 bg-neutral-50 dark:bg-neutral-900/30" : ""}`}
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleNodeExpanded(node.id)}
                className="flex h-9 w-9 items-center justify-center hover:text-foreground text-neutral-400 transition-transform sm:h-auto sm:w-auto sm:p-1"
                title={isExpanded ? "Collapse" : "Expand"}
              >
                {isExpanded ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>
            ) : (
              <span className="hidden w-6 sm:block" />
            )}

            {depth === 0 && (
              node.imageUrl ? (
                <RemoteImage src={node.imageUrl} alt={node.name} className="h-4 w-4 shrink-0 object-contain" />
              ) : (
                <span className="text-xs font-bold text-primary shrink-0">{node.name.charAt(0)}</span>
              )
            )}

            <button
              type="button"
              onClick={() => setSelectedDetail(node)}
              className="min-w-0 max-w-full truncate text-left text-sm font-semibold text-neutral-900 hover:underline dark:text-white"
            >
              {node.name}
            </button>

            <span className="hidden font-mono text-xs text-neutral-400 md:inline">/{node.slug}</span>

            {node.status === "ARCHIVED" ? (
              <Badge variant="destructive" className="text-[10px] py-0 px-1.5 font-medium">
                Archived
              </Badge>
            ) : node.status === "INACTIVE" || node.isActive === false ? (
              <Badge variant="muted" className="text-[10px] py-0 px-1.5 font-medium">
                Inactive
              </Badge>
            ) : null}

            {node.productCount !== undefined && node.productCount > 0 && (
              <Link
                href={`/admin/product?categoryId=${node.id}`}
                className="inline-flex items-center gap-1 rounded-md bg-secondary/80 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:text-primary transition-colors"
                title="View products in this category"
              >
                <Package className="h-3 w-3" />
                {node.productCount}
              </Link>
            )}
          </div>

          <button
            type="button"
            onClick={() => setActionsOpenFor(actionsOpenFor === node.id ? null : node.id)}
            aria-label={`Actions for ${node.name}`}
            aria-expanded={actionsOpenFor === node.id}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 md:hidden"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>

          <div
            className={`${
              actionsOpenFor === node.id ? "flex" : "hidden"
            } w-full flex-wrap items-center gap-1 border-t border-border/50 pt-2 md:flex md:w-auto md:border-0 md:pt-0 md:opacity-80 md:group-hover:opacity-100 transition-opacity [&_button]:max-md:h-10 [&_button]:max-md:w-10 [&_svg]:max-md:h-4 [&_svg]:max-md:w-4`}
          >
            <Button
              variant="ghost"
              size="sm"
              title="Add Child Category"
              onClick={() => openCreate(node.id)}
              className="h-7 w-7 p-0 rounded-lg text-neutral-500 hover:text-foreground"
            >
              <Plus className="h-3 w-3" />
            </Button>

            <Button
              variant="ghost"
              size="sm"
              title="Edit category"
              onClick={() => openEdit(node)}
              className="h-7 w-7 p-0 rounded-lg"
            >
              <Pencil className="h-3 w-3" />
            </Button>

            <Button
              variant="ghost"
              size="sm"
              title="Move category in tree"
              onClick={() => {
                const flat = flatCategories.find((c) => c.id === node.id);
                if (flat) {
                  setMoveTarget(flat);
                  setNewParentId(flat.parentId ?? "none");
                }
              }}
              className="h-7 w-7 p-0 rounded-lg text-sky-500 hover:text-sky-600"
            >
              <ArrowRightLeft className="h-3 w-3" />
            </Button>

            {node.status === "ARCHIVED" ? (
              <Button
                variant="ghost"
                size="sm"
                title="Restore category"
                onClick={() => setRestoreTarget({ id: node.id, name: node.name })}
                className="h-7 w-7 p-0 rounded-lg text-emerald-500 hover:text-emerald-600"
              >
                <RotateCcw className="h-3 w-3" />
              </Button>
            ) : (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  title={node.status === "ACTIVE" ? "Deactivate category" : "Activate category"}
                  className={`h-7 w-7 p-0 rounded-lg ${
                    node.status === "ACTIVE"
                      ? "text-amber-500 hover:text-amber-600"
                      : "text-emerald-500 hover:text-emerald-600"
                  }`}
                  onClick={() =>
                    setStatusToggleTarget({
                      id: node.id,
                      name: node.name,
                      activate: node.status !== "ACTIVE",
                    })
                  }
                >
                  {node.status === "ACTIVE" ? (
                    <XCircle className="h-3 w-3" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                </Button>

                <Button
                  variant="ghost"
                  size="sm"
                  title="Archive category"
                  onClick={() => {
                    const flat = flatCategories.find((c) => c.id === node.id);
                    if (flat) setArchiveTarget(flat);
                  }}
                  className="h-7 w-7 p-0 rounded-lg text-amber-500 hover:text-amber-600"
                >
                  <Archive className="h-3 w-3" />
                </Button>
              </>
            )}

            <Button
              variant="ghost"
              size="sm"
              title="Permanently delete category"
              onClick={() => {
                const flat = flatCategories.find((c) => c.id === node.id);
                if (flat) setDeleteTarget(flat);
              }}
              className="h-7 w-7 p-0 rounded-lg text-rose-500 hover:bg-rose-500/10"
            >
              <Trash2 className="h-3 w-3" />
            </Button>
          </div>
        </div>

        {hasChildren && isExpanded && (
          <div className="space-y-0.5">
            {children.map((child) => renderTreeNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Actions */}
      <div className="flex items-center justify-end">
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={purgeCacheMutation.isPending}
            onClick={() => setShowPurgeConfirm(true)}
            className="gap-2 rounded-xl text-xs font-semibold h-10 border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-neutral-400 ${
                purgeCacheMutation.isPending ? "animate-spin text-indigo-500" : ""
              }`}
            />
            <span>Purge Redis Cache</span>
          </Button>

          <Button
            onClick={() => openCreate()}
            className="gap-2 rounded-xl bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 px-4 h-10 shadow-sm text-xs font-bold"
          >
            <Plus className="h-4 w-4" />
            Create Category
          </Button>
        </div>
      </div>

      {/* Toolbar: Search, Status Filter, Tree Expansion, View Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-1 items-center gap-2">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              id="admin-category-search-input"
              name="categorySearch"
              aria-label="Search categories"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search category, slug, or full hierarchy path..."
              className="flex h-10 w-full rounded-xl border border-input bg-background pl-9 pr-4 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary shadow-2xs"
            />
          </div>

          <select
            id="admin-category-status-filter"
            name="statusFilter"
            aria-label="Filter by category status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 rounded-xl border border-input bg-background px-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary shadow-2xs cursor-pointer"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active Only</option>
            <option value="INACTIVE">Inactive Only</option>
            <option value="ARCHIVED">Archived Only</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          {viewMode === "tree" && (
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={expandAll}
                className="h-8 text-xs font-medium text-neutral-500 hover:text-foreground"
              >
                Expand All
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={collapseAll}
                className="h-8 text-xs font-medium text-neutral-500 hover:text-foreground"
              >
                Collapse All
              </Button>
            </div>
          )}

          <div className="flex items-center gap-1 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white/60 dark:bg-neutral-900/60 p-1 shadow-xs">
            <button
              type="button"
              onClick={() => setViewMode("tree")}
              className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                viewMode === "tree"
                  ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-950"
                  : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
              }`}
            >
              <ListTree className="h-3.5 w-3.5" />
              Tree View
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                viewMode === "table"
                  ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-950"
                  : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
              }`}
            >
              <TableIcon className="h-3.5 w-3.5" />
              Table View
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      {viewMode === "table" ? (
        <DataTable
          columns={columns}
          data={filteredFlatCategories}
          isLoading={isLoading}
          isFetching={isFetching}
          emptyMessage="No category taxonomy nodes found matching your filters."
        />
      ) : (
        <div className="rounded-3xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#121214] p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between border-b border-border/40 pb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400 flex items-center gap-2">
              <FolderTree className="h-4 w-4 text-primary" />
              Canonical Category Tree
            </h3>
            <span className="text-xs text-neutral-400">
              {flatCategories.length} categories registered
            </span>
          </div>

          <div className="space-y-1">
            {isLoading ? (
              <div className="py-12 text-center text-xs text-neutral-400 animate-pulse">
                Loading category hierarchy...
              </div>
            ) : !filteredTree || filteredTree.length === 0 ? (
              <div className="py-12 text-center text-xs text-neutral-400">
                {rawTree && rawTree.length > 0
                  ? "No categories matched your search or status filter."
                  : "No categories found. Create a root category to begin organizing your marketplace."}
              </div>
            ) : (
              filteredTree.map((root) => renderTreeNode(root, 0))
            )}
          </div>
        </div>
      )}

      <CategoryFormDialog
        open={openForm}
        onOpenChange={(next) => {
          setOpenForm(next);
          if (!next) setEditingCategory(null);
        }}
        editingCategory={editingCategory}
        methods={methods}
        parentOptions={parentOptions}
        selectedParentId={selectedParentId}
        saving={createMutation.isPending || updateMutation.isPending}
        onSubmit={(data) =>
          editingCategory
            ? updateMutation.mutate({ id: editingCategory.id, values: data })
            : createMutation.mutate(data)
        }
      />

      <MoveCategoryDialog
        target={moveTarget}
        newParentId={newParentId}
        onNewParentChange={setNewParentId}
        options={moveParentOptions}
        pending={moveMutation.isPending}
        onClose={() => setMoveTarget(null)}
        onConfirm={(id, targetParentId) => moveMutation.mutate({ id, targetParentId })}
      />

      <CategoryDetailDialog
        category={selectedDetail}
        onClose={() => setSelectedDetail(null)}
        onEdit={(category) => {
          openEdit(category);
          setSelectedDetail(null);
        }}
      />

      <CategoryConfirmDialogs
        archive={{
          target: archiveTarget,
          onClose: () => setArchiveTarget(null),
          pending: archiveMutation.isPending,
          onConfirm: (id) => archiveMutation.mutate(id),
        }}
        hardDelete={{
          target: deleteTarget,
          onClose: () => setDeleteTarget(null),
          pending: deleteMutation.isPending,
          onConfirm: (id) => deleteMutation.mutate(id),
        }}
        purge={{
          open: showPurgeConfirm,
          onOpenChange: setShowPurgeConfirm,
          pending: purgeCacheMutation.isPending,
          onConfirm: () => purgeCacheMutation.mutate(),
        }}
        restore={{
          target: restoreTarget,
          onClose: () => setRestoreTarget(null),
          pending: restoreMutation.isPending,
          onConfirm: (id) => restoreMutation.mutate(id),
        }}
        statusToggle={{
          target: statusToggleTarget,
          onClose: () => setStatusToggleTarget(null),
          pending: toggleStatusMutation.isPending,
          onConfirm: (target) =>
            toggleStatusMutation.mutate({ id: target.id, activate: target.activate }),
        }}
      />
    </div>
  );
}
