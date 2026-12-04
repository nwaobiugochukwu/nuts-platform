"use client";

import { categoryService } from "@/api";
import { vendorApi } from "@/api/core/client";
import type { VendorVariantResponseDto } from "@/api/dto/variant";
import { ManagementToolbar } from "@/components/data/ManagementToolbar";
import { DataTable } from "@/components/data/DataTable";
import { ConfirmDialog } from "@/components/modal/ConfirmDialog";
import { type ProductVariantItem } from "@/components/domain/product/ProductVariantBuilder";
import { Button } from "@/components/ui/button";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { queryKey } from "@/lib/query-key";
import { getApiErrorMessage } from "@/lib/api-error";
import { zodResolver } from "@/lib/zod-resolver";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { createIntentIds } from "@/lib/intent-id";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { StockAdjustmentDialog, VENDOR_STOCK_COPY } from "@/components/domain/product/StockAdjustmentDialog";
import { stockSchema, type StockFormData } from "@/components/domain/product/stock-adjustment.model";
import { VendorProductFormDialog } from "@/components/domain/product/vendor/VendorProductFormDialog";
import { buildProductColumns } from "@/components/domain/product/vendor/vendor-product-columns";
import { defaultProductValues, productImages, productSchema, type ProductFormData, type VendorProduct } from "@/components/domain/product/vendor/vendor-product.model";

export default function DashboardProductPage() {
  const [open, setOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<VendorProduct | null>(null);
  const [stockProduct, setStockProduct] = useState<VendorProduct | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VendorProduct | null>(null);
  const [toggleActiveTarget, setToggleActiveTarget] = useState<VendorProduct | null>(null);
  const [variantsList, setVariantsList] = useState<ProductVariantItem[]>([]);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const qc = useQueryClient();
  const debouncedSearch = useDebouncedValue(search.trim());

  const { data, isLoading, isFetching } = useQuery({
    queryKey: [...queryKey.vendor.product, debouncedSearch, status, page],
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

      const res = await vendorApi.get<VendorProduct[]>("/vendors/products", { params });
      return res;
    },
  });

  const { data: categoriesData } = useQuery({
    queryKey: queryKey.category.list(),
    queryFn: async () => {
      const res = await categoryService.getAll();
      return res.data;
    },
    enabled: open,
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 10,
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
    qc.invalidateQueries({ queryKey: queryKey.vendor.product });

  const createMutation = useMutation({
    mutationFn: (values: ProductFormData) =>
      vendorApi.post("/vendors/products", {
        name: values.name.trim(),
        sku: values.sku.trim().toUpperCase(),
        price: values.price,
        hasVariants: values.hasVariants,
        stock: values.hasVariants ? 0 : (values.stock ?? 0),
        categoryId: values.categoryId,
        ...(values.description?.trim() ? { description: values.description.trim() } : {}),
        ...(values.imageUrls?.length ? { imageUrls: values.imageUrls, imageUrl: values.imageUrls[0] } : {}),
        ...(values.hasVariants && variantsList.length > 0 ? { variants: variantsList } : {}),
      }),
    onSuccess: () => {
      toast.success("Product listed successfully in your store!");
      refreshProducts();
      setOpen(false);
      methods.reset(defaultProductValues);
      setVariantsList([]);
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to create product listing")),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, values }: { id: string; values: ProductFormData }) =>
      vendorApi.patch(`/vendors/products/${id}`, {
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
      toast.success("Product listing updated successfully!");
      refreshProducts();
      setOpen(false);
      setEditingProduct(null);
      setVariantsList([]);
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to update product")),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => vendorApi.delete(`/vendors/products/${id}/permanent`),
    onSuccess: () => {
      toast.success("Product permanently deleted from your store");
      refreshProducts();
      setDeleteTarget(null);
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to delete product")),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      vendorApi.patch(`/vendors/products/${id}/${active ? "deactivate" : "reactivate"}`),
    onSuccess: () => {
      toast.success("Product status updated");
      refreshProducts();
      setToggleActiveTarget(null);
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to update product status")),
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
      vendorApi.patch(`/vendors/products/${id}/stock`, {
        quantity,
        ...(description ? { description } : {}),
        requestId: stockIntents.forIntent(`${id}|${quantity}|${description ?? ""}`),
      }),
    onSuccess: () => {
      stockIntents.done();
      toast.success("Inventory stock adjusted");
      refreshProducts();
      setStockOpen(false);
      setStockProduct(null);
      stockMethods.reset({ quantity: 1, description: "" });
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Failed to adjust stock")),
  });

  const openCreate = () => {
    setEditingProduct(null);
    setVariantsList([]);
    methods.reset(defaultProductValues);
    setOpen(true);
  };

  const openEdit = async (product: VendorProduct) => {
    setEditingProduct(product);
    methods.reset({
      name: product.name ?? "",
      sku: product.sku ?? "",
      price: product.price ?? 0,
      stock: product.stock ?? 0,
      hasVariants: Boolean(product.hasVariants),
      categoryId: product.category?.id ?? "",
      description: product.description ?? "",
      imageUrls: productImages(product),
    });

    if (product.hasVariants) {
      try {
        const res = await vendorApi.get<{ variants: VendorVariantResponseDto[] }>(`/vendors/products/${product.id}/variants`);
        const list = res.data.variants;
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

  const openStock = (product: VendorProduct) => {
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

      <ManagementToolbar
        value={search}
        onChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        placeholder="Search by title, SKU, or keyword..."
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

      <DataTable
        columns={columns}
        data={Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : []}
        isLoading={isLoading}
        isFetching={isFetching}
        emptyMessage="No product listings found in your store."
        pagination={
          data?.meta
            ? {
                page: data.meta.page ?? page,
                limit: data.meta.limit ?? 25,
                total: data.meta.totalItems ?? data.meta.total ?? 0,
                totalPages: data.meta.totalPages,
                hasNextPage: data.meta.hasNextPage,
                hasPrevPage: data.meta.hasPreviousPage,
                onPageChange: (newPage) => setPage(newPage),
              }
            : undefined
        }
      />

      <VendorProductFormDialog
        open={open}
        onOpenChange={setOpen}
        onClosed={() => setEditingProduct(null)}
        editingProduct={editingProduct}
        methods={methods}
        categories={categoriesData ?? []}
        variantsList={variantsList}
        onVariantsChange={setVariantsList}
        isSaving={createMutation.isPending || updateMutation.isPending}
        onCreate={(values) => createMutation.mutate(values)}
        onUpdate={(id, values) => updateMutation.mutate({ id, values })}
      />

      {/* ADJUST STOCK MODAL */}
      <StockAdjustmentDialog
        open={stockOpen}
        onOpenChange={setStockOpen}
        product={stockProduct}
        copy={VENDOR_STOCK_COPY}
        methods={stockMethods}
        isPending={adjustStockMutation.isPending}
        onSubmit={(adjustment) => adjustStockMutation.mutate(adjustment)}
      />

      {/* CONFIRM DELETE DIALOG */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(v) => !v && setDeleteTarget(null)}
        title="Delete Product Listing"
        description={
          <>
            Are you sure you want to permanently delete{" "}
            <strong>&quot;{deleteTarget?.name}&quot;</strong> from your storefront?
          </>
        }
        confirmText="Delete Listing"
        variant="destructive"
        isLoading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />

      {/* CONFIRM TOGGLE ACTIVE DIALOG */}
      <ConfirmDialog
        open={Boolean(toggleActiveTarget)}
        onOpenChange={(v) => !v && setToggleActiveTarget(null)}
        title={toggleActiveTarget?.isActive ? "Deactivate Product Listing" : "Reactivate Product Listing"}
        description={
          toggleActiveTarget?.isActive ? (
            <>
              Are you sure you want to deactivate <strong>&quot;{toggleActiveTarget?.name}&quot;</strong>? It will no longer be visible to customers on your storefront until reactivated.
            </>
          ) : (
            <>
              Reactivate <strong>&quot;{toggleActiveTarget?.name}&quot;</strong>? It will immediately become visible to shoppers again.
            </>
          )
        }
        confirmText={toggleActiveTarget?.isActive ? "Deactivate Listing" : "Reactivate Listing"}
        variant={toggleActiveTarget?.isActive ? "destructive" : "default"}
        isLoading={toggleActiveMutation.isPending}
        onConfirm={() => {
          if (toggleActiveTarget) {
            toggleActiveMutation.mutate(
              { id: toggleActiveTarget.id, active: !!toggleActiveTarget.isActive },
              { onSettled: () => setToggleActiveTarget(null) }
            );
          }
        }}
      />
    </div>
  );
}
