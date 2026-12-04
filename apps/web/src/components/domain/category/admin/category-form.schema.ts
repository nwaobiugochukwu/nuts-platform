import { z } from "zod";

/** What the admin may enter when creating or editing a category. */
export const createCategorySchema = z.object({
  name: z.string().min(2, "Category name must be at least 2 characters").max(100),
  slug: z.string().max(120).optional().or(z.literal("")),
  parentId: z.string().optional().or(z.literal("")),
  description: z.string().max(500).optional().or(z.literal("")),
  imageUrl: z.string().optional().or(z.literal("")),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).default("ACTIVE"),
  sortOrder: z.coerce.number().min(0).default(0),
});

export type CategoryFormData = z.infer<typeof createCategorySchema>;
