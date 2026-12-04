import { z } from "zod";

export interface AdminDiscount {
  id: string;
  code: string;
  type: "PERCENTAGE" | "FIXED";
  value: number;
  usageCount: number;
  isActive: boolean;
  platformwide?: boolean;
  firstOrderOnly?: boolean;
  stackable?: boolean;
  autoApply?: boolean;
  minQuantity?: number | null;
  applicableCategoryIds?: string[];
  perUserUsageLimit?: number | null;
  minOrderAmount?: number | null;
  maxDiscountAmount?: number | null;
  usageLimit?: number | null;
  startsAt?: string | null;
  expiresAt?: string | null;
  description?: string | null;
}

export function toInputDateTime(dateStr?: string | null): string {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const optionalNumber = (minVal = 0, label = "Value") =>
  z
    .union([z.number(), z.string(), z.null(), z.undefined()])
    .transform((val) => {
      if (val === "" || val === null || val === undefined) return undefined;
      const num = typeof val === "string" ? Number(val.trim()) : Number(val);
      if (isNaN(num)) return undefined;
      return num;
    })
    .pipe(
      z
        .number()
        .min(minVal, `${label} cannot be negative`)
        .optional()
    );

const optionalPositiveInt = (label: string) =>
  z
    .union([z.number(), z.string(), z.null(), z.undefined()])
    .transform((val) => {
      if (val === "" || val === null || val === undefined) return null;
      if (typeof val === "string") {
        const trimmed = val.trim();
        if (trimmed === "") return null;
        const num = Number(trimmed);
        if (isNaN(num)) return null;
        if (num === 0) return null;
        return num;
      }
      if (typeof val === "number") {
        if (isNaN(val) || val === 0) return null;
        return val;
      }
      return null;
    })
    .pipe(
      z.union([
        z
          .number()
          .int(`${label} must be a whole number`)
          .positive(`${label} must be greater than 0`),
        z.null(),
      ])
    );

export const createDiscountSchema = z
  .object({
    // Optional here: an automatic discount has no code (checked in superRefine).
    code: z.string().max(50).optional().or(z.literal("")),
    autoApply: z.boolean().default(false),
    minQuantity: optionalPositiveInt("Minimum items"),
    type: z.enum(["PERCENTAGE", "FIXED"]),
    value: z.coerce.number().positive("Value must be greater than 0"),
    description: z.string().max(256).optional().or(z.literal("")),
    minOrderAmount: optionalNumber(0, "Minimum basket size"),
    maxDiscountAmount: optionalNumber(0, "Maximum discount cap"),
    usageLimit: optionalPositiveInt("Global usage limit"),
    perUserUsageLimit: optionalPositiveInt("Per-customer usage limit"),
    startsAt: z.string().optional().or(z.literal("")),
    expiresAt: z.string().optional().or(z.literal("")),
    platformwide: z.boolean().default(true),
    firstOrderOnly: z.boolean().default(false),
    stackable: z.boolean().default(false),
    applicableCategoryIds: z.array(z.string()).default([]),
  })
  .superRefine((data, ctx) => {
    const code = (data.code ?? "").trim();
    if (data.autoApply) {
      if ((data.description ?? "").trim().length < 3) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Name this offer: shoppers see it at checkout",
          path: ["description"],
        });
      }
    } else if (code.length < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Code must be at least 3 characters",
        path: ["code"],
      });
    } else if (!/^[A-Za-z0-9_-]+$/.test(code)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Alphanumeric, hyphens and underscores only",
        path: ["code"],
      });
    }
    if (data.type === "PERCENTAGE" && data.value > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Percentage discount cannot exceed 100%",
        path: ["value"],
      });
    }

    if (
      data.usageLimit &&
      data.perUserUsageLimit &&
      data.perUserUsageLimit > data.usageLimit
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Per-customer limit (${data.perUserUsageLimit}) cannot exceed global limit (${data.usageLimit})`,
        path: ["perUserUsageLimit"],
      });
    }
  });

export type CreateDiscountFormData = z.infer<typeof createDiscountSchema>;

export const EMPTY_DISCOUNT_FORM: Partial<CreateDiscountFormData> = {
  code: "",
  autoApply: false,
  minQuantity: undefined,
  type: "PERCENTAGE",
  value: 10,
  description: "",
  minOrderAmount: 0,
  maxDiscountAmount: undefined,
  usageLimit: undefined,
  perUserUsageLimit: 1,
  startsAt: "",
  expiresAt: "",
  platformwide: true,
  firstOrderOnly: false,
  stackable: false,
  applicableCategoryIds: [],
};

/** The form values for editing an existing discount. */
export function discountToFormValues(
  discount: AdminDiscount,
): Partial<CreateDiscountFormData> {
  return {
    code: discount.autoApply ? "" : discount.code,
    autoApply: discount.autoApply ?? false,
    minQuantity: discount.minQuantity ?? undefined,
    type: discount.type,
    value: discount.value,
    description: discount.description ?? "",
    minOrderAmount: discount.minOrderAmount ?? 0,
    maxDiscountAmount: discount.maxDiscountAmount ?? undefined,
    usageLimit: discount.usageLimit ?? undefined,
    perUserUsageLimit: discount.perUserUsageLimit ?? undefined,
    startsAt: toInputDateTime(discount.startsAt),
    expiresAt: toInputDateTime(discount.expiresAt),
    platformwide: discount.platformwide ?? true,
    firstOrderOnly: discount.firstOrderOnly ?? false,
    stackable: discount.stackable ?? false,
    applicableCategoryIds: discount.applicableCategoryIds ?? [],
  };
}

/** The request body for creating or updating a discount. */
export const discountPayload = (values: CreateDiscountFormData) => ({
  // Automatic discounts have no code; the server generates an internal id.
  ...(values.autoApply ? {} : { code: (values.code ?? "").trim().toUpperCase() }),
  autoApply: values.autoApply,
  minQuantity: values.autoApply ? (values.minQuantity ?? null) : null,
  type: values.type,
  value: values.value,
  description: values.description?.trim() || null,
  minOrderAmount: values.minOrderAmount || 0,
  maxDiscountAmount:
    values.type === "PERCENTAGE" && values.maxDiscountAmount
      ? values.maxDiscountAmount
      : null,
  usageLimit:
    values.usageLimit !== null && values.usageLimit !== undefined && values.usageLimit > 0
      ? values.usageLimit
      : null,
  perUserUsageLimit:
    values.perUserUsageLimit !== null &&
    values.perUserUsageLimit !== undefined &&
    values.perUserUsageLimit > 0
      ? values.perUserUsageLimit
      : null,
  expiresAt: values.expiresAt ? new Date(values.expiresAt).toISOString() : null,
  startsAt: values.startsAt ? new Date(values.startsAt).toISOString() : null,
  platformwide: values.platformwide ?? true,
  firstOrderOnly: values.firstOrderOnly ?? false,
  stackable: values.stackable ?? false,
  applicableCategoryIds: values.applicableCategoryIds ?? [],
});
