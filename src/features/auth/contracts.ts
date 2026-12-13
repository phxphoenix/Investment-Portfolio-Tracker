import { z } from "zod";
import { CurrencyCodeSchema } from "@/lib/contracts/common";

export const RegisterInputSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  name: z
    .string()
    .trim()
    .min(2, "Display name must be at least 2 characters")
    .max(80, "Display name must be at most 80 characters"),
  password: z
    .string()
    .min(12, "Password must be at least 12 characters")
    .max(128, "Password must be at most 128 characters"),
  inviteCode: z.string().trim().max(64).optional(),
});
export type RegisterInput = z.infer<typeof RegisterInputSchema>;

export const LoginInputSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z
    .string()
    .min(1, "Password is required")
    .max(128, "Password must be at most 128 characters"),
});
export type LoginInput = z.infer<typeof LoginInputSchema>;

export const UpdatePreferencesSchema = z
  .object({
    privacyMode: z.boolean().optional(),
    baseCurrency: CurrencyCodeSchema.optional(),
  })
  .refine(
    (data) =>
      data.privacyMode !== undefined || data.baseCurrency !== undefined,
    { message: "At least one preference field must be provided" }
  );
export type UpdatePreferencesInput = z.infer<typeof UpdatePreferencesSchema>;

export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z
    .string()
    .min(12, "New password must be at least 12 characters")
    .max(128, "New password must be at most 128 characters"),
});
export type ChangePasswordInput = z.infer<typeof ChangePasswordSchema>;
