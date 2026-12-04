"use client";

import { adminApi } from "@/api/core/client";
import { categoryService } from "@/api/services/category";
import { ManagementToolbar } from "@/components/data/ManagementToolbar";
import { DataTable } from "@/components/data/DataTable";
import { AdminDiscountFormDialog } from "@/components/domain/promotions/admin/AdminDiscountFormDialog";
import { buildDiscountColumns } from "@/components/domain/promotions/admin/admin-discount-columns";
import {
  createDiscountSchema,
  discountPayload,
  discountToFormValues,
  EMPTY_DISCOUNT_FORM,
  type AdminDiscount,
  type CreateDiscountFormData,
} from "@/components/domain/promotions/admin/admin-discount.model";
import { ConfirmDialog } from "@/components/modal/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { queryKey } from "@/lib/query-key";
import { zodResolver } from "@/lib/zod-resolver";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

export default function AdminDiscountPage() {
  const [open, setOpen] = useState(false);
  const [editingDiscount, setEditingDiscount] = useState<AdminDiscount | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminDiscount | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<AdminDiscount | null>(null);
  const [reactivateTarget, setReactivateTarget] = useState<AdminDiscount | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const qc = useQueryClient();

  const { data, isLoading, isFetching } = useQuery({
    queryKey: queryKey.admin.discount,
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 10,
    queryFn: async () => {
      const res = await adminApi.get<AdminDiscount[]>("/admin/discounts");
      return res.data;
    },
  });

  const { data: categoriesData } = useQuery({
    queryKey: queryKey.category.list(),
    enabled: open,
    queryFn: async () => {
      const res = await categoryService.getAll();
      return res.data;
    },
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 10,
  });

  const methods = useForm<CreateDiscountFormData>({
    resolver: zodResolver(createDiscountSchema),
    defaultValues: EMPTY_DISCOUNT_FORM,
  });

  const refreshDiscounts = () =>
    qc.invalidateQueries({ queryKey: queryKey.admin.discount });

  const createMutation = useMutation({
    mutationFn: (values: CreateDiscountFormData) =>
      adminApi.post("/admin/discounts", discountPayload(values)),
    onSuccess: () => {
      toast.success("Discount coupon code created successfully!");
      refreshDiscounts();
      setOpen(false);
      methods.reset();
    },
    onError: (err: AxiosError<{ message: string }>) => {
      const msg = err?.response?.data?.message ?? "Failed to create discount code";
      toast.error(typeof msg === "string" ? msg : JSON.stringify(msg));
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      values,
    }: {
      id: string;
      values: CreateDiscountFormData;
    }) => adminApi.patch(`/admin/discounts/${id}`, discountPayload(values)),
    onSuccess: () => {
      toast.success("Discount coupon updated successfully!");
      refreshDiscounts();
      setOpen(false);
      setEditingDiscount(null);
    },
    onError: (err: AxiosError<{ message: string }>) =>
      toast.error(err?.response?.data?.message ?? "Failed to update discount code"),
  });

  const deactivateMutation = useMutation({
    mutationFn: (id: string) => adminApi.patch(`/admin/discounts/${id}/deactivate`),
    onSuccess: () => {
      toast.success("Discount code deactivated");
      refreshDiscounts();
      setDeactivateTarget(null);
    },
    onError: (err: AxiosError<{ message: string }>) =>
      toast.error(err?.response?.data?.message ?? "Failed to deactivate discount code"),
  });

  const reactivateMutation = useMutation({
    mutationFn: (id: string) => adminApi.patch(`/admin/discounts/${id}/reactivate`),
    onSuccess: () => {
      toast.success("Discount code reactivated successfully");
      refreshDiscounts();
      setReactivateTarget(null);
    },
    onError: (err: AxiosError<{ message: string }>) =>
      toast.error(err?.response?.data?.message ?? "Failed to reactivate discount code"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => adminApi.delete(`/admin/discounts/${id}`),
    onSuccess: () => {
      toast.success("Discount code deleted permanently");
      refreshDiscounts();
      setDeleteTarget(null);
    },
    onError: (err: AxiosError<{ message: string }>) =>
      toast.error(err?.response?.data?.message ?? "Failed to delete discount code"),
  });

  const copyToClipboard = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    toast.success(`Copied code "${code}" to clipboard`);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const openCreate = () => {
    setEditingDiscount(null);
    methods.reset(EMPTY_DISCOUNT_FORM);
    setOpen(true);
  };

  const openEdit = (discount: AdminDiscount) => {
    setEditingDiscount(discount);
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
          Create Coupon
        </Button>
      </div>

      <ManagementToolbar
        value={search}
        onChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        placeholder="Search coupon code or promotional description..."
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
        const rawList: AdminDiscount[] = Array.isArray(data)
          ? data
          : data && typeof data === "object" && "data" in data && Array.isArray((data as { data: unknown }).data)
          ? ((data as { data: AdminDiscount[] }).data)
          : [];
        const term = search.trim().toLowerCase();
        const filtered = rawList.filter((discount: AdminDiscount) => {
          const matchesSearch = !term || `${discount.code} ${discount.description ?? ""}`.toLowerCase().includes(term);
          const matchesStatus =
            !status ||
            (status === "active" && discount.isActive) ||
            (status === "inactive" && !discount.isActive);
          return matchesSearch && matchesStatus;
        });
        const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
        const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

        return (
          <DataTable
            columns={columns}
            data={paginated}
            isLoading={isLoading}
            isFetching={isFetching}
            emptyMessage="No promotion discount codes found."
            pagination={{
              page,
              limit: pageSize,
              total: filtered.length,
              totalPages,
              onPageChange: (newPage) => setPage(newPage),
            }}
          />
        );
      })()}

      <AdminDiscountFormDialog
        open={open}
        onOpenChange={setOpen}
        editingDiscount={editingDiscount}
        methods={methods}
        categories={categoriesData ?? []}
        isSaving={createMutation.isPending || updateMutation.isPending}
        onCreate={(values) => createMutation.mutate(values)}
        onUpdate={(id, values) => updateMutation.mutate({ id, values })}
      />

      {/* CONFIRM DEACTIVATE DIALOG */}
      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        onOpenChange={(v) => !v && setDeactivateTarget(null)}
        title="Deactivate Discount Code"
        description={
          <>
            Deactivate coupon <strong>&quot;{deactivateTarget?.code}&quot;</strong>? Customers will no
            longer be able to apply this code during checkout.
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
        title="Delete Discount Code"
        description={
          <>
            Permanently delete coupon <strong>&quot;{deleteTarget?.code}&quot;</strong>? Historical
            redemption logs will be archived.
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
        title="Reactivate Discount Code"
        description={
          <>
            Reactivate coupon code <strong>&quot;{reactivateTarget?.code}&quot;</strong>? Customers will immediately be able to apply this discount at checkout.
          </>
        }
        confirmText="Reactivate Code"
        variant="default"
        isLoading={reactivateMutation.isPending}
        onConfirm={() =>
          reactivateTarget && reactivateMutation.mutate(reactivateTarget.id)
        }
      />
    </div>
  );
}
