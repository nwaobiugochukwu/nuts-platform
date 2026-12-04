import { z } from "zod";

export const stockSchema = z.object({
  quantity: z
    .coerce
    .number()
    .int("Use a whole number")
    .refine((v) => v !== 0, "Adjustment cannot be 0"),
  description: z.string().max(250).optional().or(z.literal("")),
});

export type StockFormData = z.infer<typeof stockSchema>;
