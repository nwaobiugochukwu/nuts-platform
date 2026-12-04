"use client";

import { adminCategoryService } from "@/api";
import { adminApi } from "@/api/core/client";
import type { CategoryResponseDto } from "@/api/dto/category";
import type { AdminVariantResponseDto } from "@/api/dto/variant";
import { ManagementToolbar } from "@/components/data/ManagementToolbar";
import { DataTable } from "@/components/data/DataTable";
import { ConfirmDialog } from "@/components/modal/ConfirmDialog";
import { type ProductVariantItem } from "@/components/domain/product/ProductVariantBuilder";
import { Button } from "@/components/ui/button";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { queryKey } from "@/lib/query-key";
import { zodResolver } from "@/lib/zod-resolver";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { Plus, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { createIntentIds } from "@/lib/intent-id";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { AdminProductFormDialog } from "@/components/domain/product/admin/AdminProductFormDialog";
import { ADMIN_STOCK_COPY, StockAdjustmentDialog } from "@/components/domain/product/StockAdjustmentDialog";
import { stockSchema, type StockFormData } from "@/components/domain/product/stock-adjustment.model";
import { buildProductColumns } from "@/components/domain/product/admin/admin-product-columns";
import { defaultProductValues, productImages, productSchema, type AdminProductItem, type ProductFormData } from "@/components/domain/product/admin/admin-product.model";

export default function AdminProductPage() {
  const [open, setOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<AdminProductItem | null>(null);
  const [stockProduct, setStockProduct] = useState<AdminProductItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminProductItem | null>(null);
  const [toggleActiveTarget, setToggleActiveTarget] = useState<{
    product: AdminProductItem;
    active: boolean;
  } | null>(null);
  const [variantsList, setVariantsList] = useState<ProductVariantItem[]>([]);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const qc = useQueryClient();
  const debouncedSearch = useDebouncedValue(search.trim());

  const searchParams = useSearchParams();
  const initialCatId = searchParams.get("categoryId") || "ALL";
  const [selectedCategory, setSelectedCategory] = useState<string>(initialCatId);

  const { data, isLoading, isFetching } = useQuery({
    queryKey: [...queryKey.admin.product, debouncedSearch, status, selectedCategory, page],
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 10,
    placeholderData: (previousData) => previousData,
    queryFn: async () => {
      const params: Record<string, string | number | boolean> = {
        page,
        limit: 25,
      };

      if (debouncedSearch) params.search = debouncedSearch;
      if (status === "active") params.isActive = true;
      if (status === "inactive") params.isActive = false;
      if (selectedCategory && selectedCategory !== "ALL") params.categoryId = selectedCategory;

      const res = await adminApi.get<AdminProductItem[]>("/admin/products", { params });
      return res;
    },
  });

  const { data: vendorsData } = useQuery({
    queryKey: queryKey.admin.vendor,
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 10,
    queryFn: async () => {
      const res = await adminApi.get<{ id: string; storeName: string; email: string }[]>(
        "/admin/vendors",
        { params: { page: 1, limit: 100 } }
      );
      return res.data;
    },
  });

  const [categoriesRequested, setCategoriesRequested] = useState(false);

  const { data: categoriesData } = useQuery({
    queryKey: queryKey.admin.category,
    enabled:
      open ||
      categoriesRequested ||
      Boolean(initialCatId && initialCatId !== "ALL"),
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 10,
    queryFn: async () => {
      const res = await adminCategoryService.get();
      return res.data;
    },
  });

  const methods = useForm<ProductFormData>({
    resolver: zodResolver(productSchema),
    defaultValues: defaultProductValues,
  });

  const stockMethods = useForm<StockFormData>({
    resolver: zodResolver(stockSchema),
    defaultValues: { quantity: 1, description: "" },
  });

  const refreshProducts = () =>
    qc.invalidateQueries({ queryKey: queryKey.admin.product });

  const createMutation = useMutation({
    mutationFn: (values: ProductFormData) => {
      if (!values.vendorId) throw new Error("Vendor store is required");
      return adminApi.post("/admin/products", {
        name: values.name.trim(),
        sku: values.sku.trim().toUpperCase(),
        price: values.price,
        hasVariants: values.hasVariants,
        stock: values.hasVariants ? 0 : (values.stock ?? 0),
        vendorId: values.vendorId,
        categoryId: values.categoryId,
        ...(values.description?.trim() ? { description: values.description.trim() } : {}),
        ...(values.imageUrls?.length ? { imageUrls: values.imageUrls, imageUrl: values.imageUrls[0] } : {}),
        ...(values.hasVariants && variantsList.length > 0 ? { variants: variantsList } : {}),
      });
    },
    onSuccess: () => {
      toast.success("Product created successfully!");
      refreshProducts();
      setOpen(false);
      methods.reset(defaultProductValues);
      setVariantsList([]);
    },
    onError: (err: AxiosError<{ message: string }>) =>
      toast.error(err?.response?.data?.message ?? err?.message ?? "Failed to create product"),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, values }: { id: string; values: ProductFormData }) =>
      adminApi.patch(`/admin/products/${id}`, {
        name: values.name.trim(),
        sku: values.sku.trim().toUpperCase(),
        price: values.price,
        hasVariants: values.hasVariants,
        stock: values.hasVariants ? 0 : (values.stock ?? 0),
        categoryId: values.categoryId,
        description: values.description?.trim() || undefined,
        ...(values.imageUrls?.length ? { imageUrls: values.imageUrls, imageUrl: values.imageUrls[0] } : {}),
        ...(values.hasVariants && variantsList.length > 0 ? { variants: variantsList } : {}),
      }),
    onSuccess: () => {
      toast.success("Product updated successfully!");
      refreshProducts();
      setOpen(false);
      setEditingProduct(null);
      setVariantsList([]);
    },
    onError: (err: AxiosError<{ message: string }>) =>
      toast.error(err?.response?.data?.message ?? "Failed to update product"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => adminApi.delete(`/admin/products/${id}`),
    onSuccess: () => {
      toast.success("Product deleted successfully!");
      refreshProducts();
      setDeleteTarget(null);
    },
    onError: (err: AxiosError<{ message: string }>) =>
      toast.error(err?.response?.data?.message ?? "Failed to delete product"),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      adminApi.patch(`/admin/products/${id}/${active ? "deactivate" : "reactivate"}`),
    onSuccess: () => {
      toast.success("Product status updated");
      refreshProducts();
      setToggleActiveTarget(null);
    },
    onError: (err: AxiosError<{ message: string }>) =>
      toast.error(err?.response?.data?.message ?? "Failed to update status"),
  });

  // A double click or a retry of the same adjustment must not apply it twice.
  const stockIntents = useMemo(() => createIntentIds(), []);
  const adjustStockMutation = useMutation({
    mutationFn: ({
      id,
      quantity,
      description,
    }: {
      id: string;
      quantity: number;
      description?: string;
    }) =>
      adminApi.patch(`/admin/products/${id}/stock`, {
        quantity,
        ...(description ? { description } : {}),
        requestId: stockIntents.forIntent(`${id}|${quantity}|${description ?? ""}`),
      }),
    onSuccess: () => {
      stockIntents.done();
      toast.success("Stock inventory updated");
      refreshProducts();
      setStockOpen(false);
      setStockProduct(null);
      stockMethods.reset({ quantity: 1, description: "" });
    },
    onError: (err: AxiosError<{ message: string }>) =>
      toast.error(err?.response?.data?.message ?? "Failed to adjust stock"),
  });

  const openCreate = () => {
    setEditingProduct(null);
    setVariantsList([]);
    methods.reset(defaultProductValues);
    setOpen(true);
  };

  const openEdit = async (product: AdminProductItem) => {
    setEditingProduct(product);
    methods.reset({
      name: product.name ?? "",
      sku: product.sku ?? "",
      price: product.price ?? 0,
      stock: product.stock ?? 0,
      hasVariants: Boolean(product.hasVariants),
      vendorId: product.vendor?.id ?? "",
      categoryId: product.category?.id ?? "",
      description: product.description ?? "",
      imageUrls: productImages(product),
    });

    if (product.hasVariants) {
      try {
        const res = await adminApi.get<{ variants?: AdminVariantResponseDto[] }>(`/admin/products/${product.id}`);
        const list = res.data?.variants || [];
        setVariantsList(
          list.map((v) => ({
            id: v.id,
            options: Array.isArray(v.options) ? v.options : [],
            stock: v.stock ?? 0,
            images: Array.isArray(v.images) ? v.images : [],
          }))
        );
      } catch {
        setVariantsList([]);
      }
    } else {
      setVariantsList([]);
    }

    setOpen(true);
  };

  const openStock = (product: AdminProductItem) => {
    setStockProduct(product);
    stockMethods.reset({ quantity: 1, description: "" });
    setStockOpen(true);
  };

  const columns = buildProductColumns({
    onEdit: openEdit,
    onStock: openStock,
    onToggleActive: setToggleActiveTarget,
    onDelete: setDeleteTarget,
  });

  const categoryFilterList = useMemo(() => {
    if (!categoriesData) return [];
    function flatten(nodes: CategoryResponseDto[], ancestor = ""): { id: string; name: string; fullPath: string }[] {
      const list: { id: string; name: string; fullPath: string }[] = [];
      for (const node of nodes) {
        const currentPath = ancestor ? `${ancestor} › ${node.name}` : node.name;
        list.push({ id: node.id, name: node.name, fullPath: currentPath });
        const children = node.children || node.subCategories || [];
        if (children.length > 0) {
          list.push(...flatten(children, currentPath));
        }
      }
      return list;
    }
    return flatten(categoriesData);
  }, [categoriesData]);

  const activeCategoryObject = useMemo(() => {
    return categoryFilterList.find((c) => c.id === selectedCategory);
  }, [categoryFilterList, selectedCategory]);

  const vendorOptions = (vendorsData ?? []).map((c) => ({
    value: c.id,
    label: `${c.storeName} (${c.email})`,
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-end">
        <Button
          onClick={openCreate}
          className="gap-2 rounded-2xl bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 px-5 shadow-sm"
        >
          <Plus className="h-4 w-4" />
          Add Product
        </Button>
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="flex-1">
          <ManagementToolbar
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Search product title, SKU, or details..."
            filterValue={status}
            onFilterChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            filters={[
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ]}
            onRefresh={refreshProducts}
            isLoading={isLoading || isFetching}
          />
        </div>

        <select
          id="admin-product-category-filter"
          name="categoryFilter"
          aria-label="Filter products by category"
          value={selectedCategory}
          onFocus={() => setCategoriesRequested(true)}
          onClick={() => setCategoriesRequested(true)}
          onChange={(e) => {
            setSelectedCategory(e.target.value);
            setPage(1);
          }}
          className="h-10 rounded-xl border border-input bg-background px-3 text-xs text-foreground focus:outline-hidden focus:ring-1 focus:ring-primary shadow-2xs cursor-pointer w-full min-w-0 sm:w-auto sm:min-w-[200px]"
        >
          <option value="ALL">All Categories</option>
          {categoryFilterList.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.fullPath}
            </option>
          ))}
        </select>
      </div>

      {selectedCategory && selectedCategory !== "ALL" && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Filtered by:</span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 border border-primary/20 px-3 py-1 font-semibold text-primary">
            Category: {activeCategoryObject?.fullPath || selectedCategory}
            <button
              type="button"
              onClick={() => {
                setSelectedCategory("ALL");
                setPage(1);
              }}
              className="hover:text-foreground transition-colors cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        </div>
      )}

      <DataTable
        columns={columns}
        data={Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : []}
        isLoading={isLoading}
        isFetching={isFetching}
        emptyMessage="No products matched your search criteria."
        pagination={
          data?.meta
            ? {
                page: data.meta.page ?? page,
                limit: data.meta.limit ?? 25,
                total: data.meta.totalItems ?? data.meta.total ?? 0,
                totalPages: data.meta.totalPages,
                hasNextPage: "hasNextPage" in data.meta ? data.meta.hasNextPage : undefined,
                hasPrevPage: "hasPreviousPage" in data.meta ? data.meta.hasPreviousPage : undefined,
                onPageChange: (newPage) => setPage(newPage),
              }
            : undefined
        }
      />

      <AdminProductFormDialog
        open={open}
        onOpenChange={setOpen}
        onClosed={() => setEditingProduct(null)}
        editingProduct={editingProduct}
        methods={methods}
        categories={categoriesData ?? []}
        vendorOptions={vendorOptions}
        variantsList={variantsList}
        onVariantsChange={setVariantsList}
        isSaving={createMutation.isPending || updateMutation.isPending}
        onCreate={(values) => createMutation.mutate(values)}
        onUpdate={(id, values) => updateMutation.mutate({ id, values })}
      />

      {/* ADJUST STOCK MODAL */}
      <StockAdjustmentDialog
        copy={ADMIN_STOCK_COPY}
        open={stockOpen}
        onOpenChange={setStockOpen}
        product={stockProduct}
        methods={stockMethods}
        isPending={adjustStockMutation.isPending}
        onSubmit={(adjustment) => adjustStockMutation.mutate(adjustment)}
      />

      {/* CONFIRM DELETE DIALOG */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(v) => !v && setDeleteTarget(null)}
        title="Delete Product"
        description={
          <>
            Are you sure you want to permanently delete{" "}
            <strong>&quot;{deleteTarget?.name}&quot;</strong>? This will remove the listing and all
            associated SKU entries.
          </>
        }
        confirmText="Delete Permanently"
        variant="destructive"
        isLoading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />

      {/* CONFIRM TOGGLE ACTIVE DIALOG */}
      <ConfirmDialog
        open={Boolean(toggleActiveTarget)}
        onOpenChange={(v) => !v && setToggleActiveTarget(null)}
        title={toggleActiveTarget?.active ? "Deactivate Product" : "Reactivate Product"}
        description={
          toggleActiveTarget?.active ? (
            <>
              Are you sure you want to deactivate <strong>&quot;{toggleActiveTarget?.product.name}&quot;</strong>? It will be immediately hidden from customer storefront searches and catalog browsing.
            </>
          ) : (
            <>
              Are you sure you want to reactivate <strong>&quot;{toggleActiveTarget?.product.name}&quot;</strong>? It will become visible and purchasable by customers immediately.
            </>
          )
        }
        confirmText={toggleActiveTarget?.active ? "Deactivate Product" : "Reactivate Product"}
        variant={toggleActiveTarget?.active ? "warning" : "default"}
        isLoading={toggleActiveMutation.isPending}
        onConfirm={() => {
          if (toggleActiveTarget) {
            toggleActiveMutation.mutate({
              id: toggleActiveTarget.product.id,
              active: toggleActiveTarget.active,
            });
          }
        }}
      />
    </div>
  );
}
