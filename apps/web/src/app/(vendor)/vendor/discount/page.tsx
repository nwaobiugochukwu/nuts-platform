"use client";

import { vendorApi } from "@/api/core/client";
import { getApiErrorMessage } from "@/api/core/error";
import { ManagementToolbar } from "@/components/data/ManagementToolbar";
import { DataTable } from "@/components/data/DataTable";
import { buildDiscountColumns } from "@/components/domain/promotions/vendor/vendor-discount-columns";
import {
  VendorDiscountFormDialog,
  type ScopeMode,
} from "@/components/domain/promotions/vendor/VendorDiscountFormDialog";
import {
  createDiscountSchema,
  discountPayload,
  discountToFormValues,
  EMPTY_DISCOUNT_FORM,
  type CreateDiscountFormData,
  type VendorDiscount,
  type VendorProductOption,
} from "@/components/domain/promotions/vendor/vendor-discount.model";
import { ConfirmDialog } from "@/components/modal/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { queryKey } from "@/lib/query-key";
import { zodResolver } from "@/lib/zod-resolver";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

export default function DashboardDiscountPage() {
  const [open, setOpen] = useState(false);
  const [editingDiscount, setEditingDiscount] = useState<VendorDiscount | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VendorDiscount | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<VendorDiscount | null>(null);
  const [reactivateTarget, setReactivateTarget] = useState<VendorDiscount | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [scopeMode, setScopeMode] = useState<ScopeMode>("all");
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const qc = useQueryClient();

  const { data, isLoading, isFetching } = useQuery({
    queryKey: queryKey.vendor.discount,
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 10,
    queryFn: async () => {
      const res = await vendorApi.get<VendorDiscount[]>("/vendor/discounts");
      return res.data;
    },
  });

  const { data: vendorProducts = [] } = useQuery<VendorProductOption[]>({
    queryKey: ["vendor", "products", "discount-selector"],
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const res = await vendorApi.get<VendorProductOption[]>("/vendors/products", {
        params: { limit: 100 },
      });
      const raw = res.data;
      if (Array.isArray(raw)) return raw;
      if (
        raw &&
        typeof raw === "object" &&
        "data" in raw &&
        Array.isArray((raw as { data: unknown }).data)
      ) {
        return (raw as { data: VendorProductOption[] }).data;
      }
      return [];
    },
  });

  const methods = useForm<CreateDiscountFormData>({
    resolver: zodResolver(createDiscountSchema),
    defaultValues: EMPTY_DISCOUNT_FORM,
  });

  const refreshDiscounts = () =>
    qc.invalidateQueries({ queryKey: queryKey.vendor.discount });

  const createMutation = useMutation({
    mutationFn: (values: CreateDiscountFormData) =>
      vendorApi.post("/vendor/discounts", discountPayload(values)),
    onSuccess: () => {
      toast.success("Store discount coupon created successfully!");
      refreshDiscounts();
      setOpen(false);
      methods.reset();
    },
    onError: (err: unknown) => toast.error(getApiErrorMessage(err, "Failed to create discount code")),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      values,
    }: {
      id: string;
      values: CreateDiscountFormData;
    }) => vendorApi.patch(`/vendor/discounts/${id}`, discountPayload(values)),
    onSuccess: () => {
      toast.success("Store discount updated successfully!");
      refreshDiscounts();
      setOpen(false);
      setEditingDiscount(null);
    },
    onError: (err: unknown) => toast.error(getApiErrorMessage(err, "Failed to update discount code")),
  });

  const deactivateMutation = useMutation({
    mutationFn: (id: string) => vendorApi.patch(`/vendor/discounts/${id}/deactivate`),
    onSuccess: () => {
      toast.success("Discount coupon deactivated");
      refreshDiscounts();
      setDeactivateTarget(null);
    },
    onError: (err: unknown) => toast.error(getApiErrorMessage(err, "Failed to deactivate discount code")),
  });

  const reactivateMutation = useMutation({
    mutationFn: (id: string) => vendorApi.patch(`/vendor/discounts/${id}/reactivate`),
    onSuccess: () => {
      toast.success("Discount coupon reactivated successfully");
      refreshDiscounts();
      setReactivateTarget(null);
    },
    onError: (err: unknown) => toast.error(getApiErrorMessage(err, "Failed to reactivate discount code")),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => vendorApi.delete(`/vendor/discounts/${id}`),
    onSuccess: () => {
      toast.success("Discount coupon deleted");
      refreshDiscounts();
      setDeleteTarget(null);
    },
    onError: (err: unknown) => toast.error(getApiErrorMessage(err, "Failed to delete discount code")),
  });

  const copyToClipboard = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    toast.success(`Copied "${code}" to clipboard`);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const openCreate = () => {
    setEditingDiscount(null);
    setProductSearch("");
    setScopeMode("all");
    methods.reset(EMPTY_DISCOUNT_FORM);
    setOpen(true);
  };

  const openEdit = (discount: VendorDiscount) => {
    setEditingDiscount(discount);
    setProductSearch("");
    setScopeMode(discount.applicableProductIds?.length ? "specific" : "all");
    methods.reset(discountToFormValues(discount));
    setOpen(true);
  };

  const columns = buildDiscountColumns({
    copiedCode,
    onCopy: copyToClipboard,
    onEdit: openEdit,
    onDeactivate: setDeactivateTarget,
    onReactivate: setReactivateTarget,
    onDelete: setDeleteTarget,
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-end">
        <Button
          onClick={openCreate}
          className="w-full sm:w-auto justify-center gap-2 rounded-2xl bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200 px-5 shadow-sm"
        >
          <Plus className="h-4 w-4" />
          Create Discount
        </Button>
      </div>

      <ManagementToolbar
        value={search}
        onChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        placeholder="Search your coupon codes or description..."
        filterValue={status}
        onFilterChange={(v) => {
          setStatus(v);
          setPage(1);
        }}
        filters={[
          { value: "active", label: "Active Coupons" },
          { value: "inactive", label: "Disabled Coupons" },
        ]}
        onRefresh={refreshDiscounts}
        isLoading={isLoading || isFetching}
      />

      {(() => {
        const rawList: VendorDiscount[] = Array.isArray(data)
          ? data
          : data && typeof data === "object" && "data" in data && Array.isArray((data as { data: unknown }).data)
          ? ((data as { data: VendorDiscount[] }).data)
          : [];
        const filtered = rawList.filter((discount: VendorDiscount) => {
          const q = search.trim().toLowerCase();
          const matchesSearch = !q || `${discount.code} ${discount.description ?? ""}`
            .toLowerCase()
            .includes(q);
          const matchesStatus =
            !status ||
            (status === "active" && discount.isActive) ||
            (status === "inactive" && !discount.isActive);
          return matchesSearch && matchesStatus;
        });
        const paginatedData = filtered.slice((page - 1) * pageSize, page * pageSize);

        return (
          <DataTable
            columns={columns}
            data={paginatedData}
            isLoading={isLoading}
            isFetching={isFetching}
            emptyMessage="No promotion coupon codes found for your store."
            pagination={{
              page,
              limit: pageSize,
              total: filtered.length,
              totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)),
              onPageChange: (newPage) => setPage(newPage),
            }}
          />
        );
      })()}

      {/* CREATE / EDIT DISCOUNT MODAL */}
      <VendorDiscountFormDialog
        open={open}
        onOpenChange={setOpen}
        editingDiscount={editingDiscount}
        methods={methods}
        vendorProducts={vendorProducts}
        productSearch={productSearch}
        onProductSearchChange={setProductSearch}
        scopeMode={scopeMode}
        onScopeModeChange={setScopeMode}
        isSaving={createMutation.isPending || updateMutation.isPending}
        onCreate={(values) => createMutation.mutate(values)}
        onUpdate={(id, values) => updateMutation.mutate({ id, values })}
      />

      {/* CONFIRM DEACTIVATE DIALOG */}
      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        onOpenChange={(v) => !v && setDeactivateTarget(null)}
        title="Deactivate Coupon"
        description={
          <>
            Deactivate discount code <strong>&quot;{deactivateTarget?.code}&quot;</strong>? Customers
            will no longer be able to apply it in your store.
          </>
        }
        confirmText="Deactivate Code"
        variant="warning"
        isLoading={deactivateMutation.isPending}
        onConfirm={() =>
          deactivateTarget && deactivateMutation.mutate(deactivateTarget.id)
        }
      />

      {/* CONFIRM DELETE DIALOG */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(v) => !v && setDeleteTarget(null)}
        title="Delete Coupon"
        description={
          <>
            Permanently delete coupon <strong>&quot;{deleteTarget?.code}&quot;</strong>? This action
            cannot be undone.
          </>
        }
        confirmText="Delete Code"
        variant="destructive"
        isLoading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />

      {/* CONFIRM REACTIVATE DIALOG */}
      <ConfirmDialog
        open={Boolean(reactivateTarget)}
        onOpenChange={(v) => !v && setReactivateTarget(null)}
        title="Reactivate Coupon"
        description={
          <>
            Reactivate discount code <strong>&quot;{reactivateTarget?.code}&quot;</strong>? Customers will be able to apply it on their orders again.
          </>
        }
        confirmText="Reactivate Code"
        isLoading={reactivateMutation.isPending}
        onConfirm={() =>
          reactivateTarget && reactivateMutation.mutate(reactivateTarget.id)
        }
      />
    </div>
  );
}
