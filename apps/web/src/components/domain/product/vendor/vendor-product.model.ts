import { z } from "zod";

export interface VendorProduct {
  id: string;
  name: string;
  slug?: string;
  sku: string;
  price: number;
  stock: number;
  hasVariants?: boolean;
  description?: string | null;
  isActive: boolean;
  createdAt: string;
  category?: { id: string; name?: string; slug?: string; path?: string };
  images?: Array<{ url?: string; publicId?: string }>;
  imageUrl?: string | null;
}

export const productSchema = z.object({
  name: z.string().min(2, "Product name is required").max(200),
  sku: z
    .string()
    .min(2, "SKU is required")
    .max(100)
    .regex(/^[A-Za-z0-9_-]+$/, "Letters, numbers, hyphens, and underscores only"),
  price: z.coerce.number().min(0, "Price must be positive"),
  stock: z.coerce.number().int().min(0, "Stock must be 0 or more").optional(),
  hasVariants: z.boolean().default(false),
  categoryId: z.string().min(1, "Choose a category"),
  description: z.string().max(1500).optional().or(z.literal("")),
  imageUrls: z.array(z.string()).max(6).optional(),
});

export type ProductFormData = z.infer<typeof productSchema>;

export const defaultProductValues: ProductFormData = {
  name: "",
  sku: "",
  price: 0,
  stock: 10,
  hasVariants: false,
  categoryId: "",
  description: "",
  imageUrls: [],
};

export function productImages(product: VendorProduct) {
  return (
    product.images?.map((img) => img.url ?? img.publicId ?? "").filter(Boolean) ??
    (product.imageUrl ? [product.imageUrl] : [])
  );
}
