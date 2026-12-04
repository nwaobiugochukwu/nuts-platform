import { z } from "zod";

export const registerSchema = z
  .object({
    firstName: z.string().min(1, "First name is required"),
    lastName: z.string().min(1, "Last name is required"),
    email: z.string().email("Invalid email address"),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .regex(
        /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#]).*$/,
        "Password must contain uppercase, lowercase, number and special character (@$!%*?&#)",
      ),
    confirmPassword: z.string().min(1, "Please confirm your password"),
    otpCode: z.string().length(6, "Verification code must be exactly 6 digits"),
    referralCode: z.string().optional(),
    shippingAddress: z.object({
      fullName: z.string().min(1, "Recipient full name is required"),
      phone: z
        .string()
        .regex(
          /^\+[1-9]\d{6,14}$/,
          "Phone number must include international country code (e.g. +2349064786655)",
        ),
      street: z.string().min(3, "Street address is required"),
      city: z.string().min(2, "City is required"),
      state: z.string().min(2, "State is required"),
      country: z.string().optional(),
    }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export type RegisterFormData = z.infer<typeof registerSchema>;

export type Step = 1 | 2 | 3;

export interface SuspendedAccountInfo {
  email: string;
  reason: string;
  suspendedUntil: string | null;
  message: string;
}
