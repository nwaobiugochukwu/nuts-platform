import { z } from "zod";

export interface VendorDiscount {
  id: string;
  code: string;
  type: "PERCENTAGE" | "FIXED";
  value: number;
  usageCount: number;
  isActive: boolean;
  minOrderAmount?: number | null;
  maxDiscountAmount?: number | null;
  usageLimit?: number | null;
  expiresAt?: string | null;
  description?: string | null;
  applicableProductIds?: string[];
  stackable?: boolean;
  autoApply?: boolean;
  minQuantity?: number | null;
}

export interface VendorProductOption {
  id: string;
  name: string;
  sku: string;
  price: number;
}

export function toInputDateTime(isoString?: string | null): string {
  if (!isoString) return "";
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return "";
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  } catch {
    return "";
  }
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

/** Mirrors the API limit for vendor-funded discounts. */
export const VENDOR_MAX_DISCOUNT_PERCENT = 50;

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
    expiresAt: z.string().optional().or(z.literal("")),
    applicableProductIds: z.array(z.string()).default([]),
    stackable: z.boolean().default(false),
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
    if (data.type === "PERCENTAGE" && data.value > VENDOR_MAX_DISCOUNT_PERCENT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Store discounts cannot exceed ${VENDOR_MAX_DISCOUNT_PERCENT}%`,
        path: ["value"],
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
  expiresAt: "",
  applicableProductIds: [],
  stackable: false,
};

/** The form values for editing an existing discount. */
export function discountToFormValues(
  discount: VendorDiscount,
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
    expiresAt: toInputDateTime(discount.expiresAt),
    applicableProductIds: discount.applicableProductIds ?? [],
    stackable: discount.stackable ?? false,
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
  expiresAt: values.expiresAt ? new Date(values.expiresAt).toISOString() : null,
  applicableProductIds: values.applicableProductIds?.length ? values.applicableProductIds : [],
  stackable: values.stackable ?? false,
});
