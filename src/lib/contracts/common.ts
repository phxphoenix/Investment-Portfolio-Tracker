import { z } from "zod";

export const TransactionTypeSchema = z.enum([
  "BUY",
  "SELL",
  "DIVIDEND",
  "WHT",
  "FEE",
  "SPLIT",
]);
export type TransactionType = z.infer<typeof TransactionTypeSchema>;

export const AssetClassSchema = z.enum([
  "ETF",
  "STOCK",
  "CRYPTO",
  "BOND",
  "COMMODITY",
  "CASH",
]);
export type AssetClass = z.infer<typeof AssetClassSchema>;

export const MarketMicSchema = z.enum([
  "XWAR",
  "XETR",
  "XLON",
  "XNYS",
  "XNAS",
  "CRYPTO",
]);
export type MarketMic = z.infer<typeof MarketMicSchema>;

export const BrokerTypeSchema = z.enum([
  "XTB",
  "MBANK",
  "IKE",
  "IKZE",
  "CRYPTO",
  "OTHER",
]);
export type BrokerType = z.infer<typeof BrokerTypeSchema>;

export const TagColorTokenSchema = z.enum([
  "viz-1",
  "viz-2",
  "viz-3",
  "viz-4",
  "viz-5",
  "viz-6",
]);
export type TagColorToken = z.infer<typeof TagColorTokenSchema>;

export const UserRoleSchema = z.enum(["USER", "ADMIN"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const UserTierSchema = z.enum(["FREE", "PRO"]);
export type UserTier = z.infer<typeof UserTierSchema>;

export const UserStatusSchema = z.enum(["ACTIVE", "SUSPENDED"]);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const CurrencyCodeSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(
    z.string().regex(/^[A-Z]{3}$/, "Must be a 3-letter ISO-4217 currency code")
  );

export const DecimalStringSchema = z
  .string()
  .trim()
  .regex(
    /^\d+(\.\d{1,10})?$/,
    "Must be a non-negative decimal string (max 10 decimals)"
  );

export const PositiveDecimalStringSchema = DecimalStringSchema.refine(
  (value) => Number(value) > 0,
  "Must be greater than zero"
);

export const UuidSchema = z.string().uuid();

export interface ProblemFieldError {
  pointer: string;
  code: string;
  message: string;
}

/** RFC 9457 Problem Details envelope (application/problem+json) */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  traceId: string;
  code: string;
  errors?: ProblemFieldError[];
}

export type ActionResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: string;
      message: string;
      fieldErrors?: Record<string, string>;
    };
