import { z } from "zod";
import {
  AssetClassSchema,
  CurrencyCodeSchema,
  MarketMicSchema,
  UserRoleSchema,
  UserStatusSchema,
  UserTierSchema,
  UuidSchema,
} from "@/lib/contracts/common";

export const ISIN_REGEX = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

export const AdminInstrumentListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  assetClass: AssetClassSchema.optional(),
  mic: MarketMicSchema.optional(),
  includeInactive: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type AdminInstrumentListQuery = z.infer<
  typeof AdminInstrumentListQuerySchema
>;

export const AdminInstrumentCreateSchema = z.object({
  ticker: z
    .string()
    .trim()
    .min(1, "Ticker is required")
    .max(32, "Ticker must be at most 32 characters")
    .transform((v) => v.toUpperCase()),
  mic: MarketMicSchema,
  isin: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v.toUpperCase()))
    .nullable()
    .optional()
    .refine(
      (v) => v === null || v === undefined || ISIN_REGEX.test(v),
      "ISIN must be a valid 12-character code (e.g. IE00BK5BQT80)"
    ),
  name: z.string().trim().min(1, "Name is required").max(160),
  assetClass: AssetClassSchema,
  listingCountry: z.string().trim().min(2).max(64),
  exposureRegion: z.string().trim().min(2).max(64),
  currency: CurrencyCodeSchema,
  providerSymbolMap: z.record(z.string().min(1), z.string().min(1)).default({}),
  isActive: z.boolean().default(true),
  verified: z.boolean().default(true),
});
export type AdminInstrumentCreateInput = z.infer<
  typeof AdminInstrumentCreateSchema
>;

export const AdminInstrumentUpdateSchema = z
  .object({
    ticker: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .transform((v) => v.toUpperCase())
      .optional(),
    mic: MarketMicSchema.optional(),
    isin: z
      .string()
      .trim()
      .transform((v) => (v === "" ? null : v.toUpperCase()))
      .nullable()
      .optional()
      .refine(
        (v) => v === null || v === undefined || ISIN_REGEX.test(v),
        "ISIN must be a valid 12-character code"
      ),
    name: z.string().trim().min(1).max(160).optional(),
    assetClass: AssetClassSchema.optional(),
    listingCountry: z.string().trim().min(2).max(64).optional(),
    exposureRegion: z.string().trim().min(2).max(64).optional(),
    currency: CurrencyCodeSchema.optional(),
    providerSymbolMap: z
      .record(z.string().min(1), z.string().min(1))
      .optional(),
    isActive: z.boolean().optional(),
    verified: z.boolean().optional(),
  })
  .refine((val) => Object.keys(val).length > 0, {
    message: "At least one field must be provided for update",
  });
export type AdminInstrumentUpdateInput = z.infer<
  typeof AdminInstrumentUpdateSchema
>;

export interface AdminInstrumentDto {
  id: string;
  isin: string | null;
  ticker: string;
  mic: z.infer<typeof MarketMicSchema>;
  name: string;
  assetClass: z.infer<typeof AssetClassSchema>;
  listingCountry: string;
  exposureRegion: string;
  currency: string;
  providerSymbolMap: Record<string, string>;
  isActive: boolean;
  verified: boolean;
  createdAt: string;
  updatedAt: string;
}

export const AdminManualSyncSchema = z.object({
  jobType: z.enum(["FULL", "EQUITIES_ETF", "CRYPTO", "FX"]).default("FULL"),
});
export type AdminManualSyncInput = z.infer<typeof AdminManualSyncSchema>;

export interface SyncJobDto {
  id: string;
  jobType: "EQUITIES_ETF" | "CRYPTO" | "FX" | "FULL";
  provider: string;
  status: "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED";
  fetchedCount: number;
  failedCount: number;
  errorSummary: string | null;
  failedTickers: Array<{
    instrumentId: string;
    symbol: string;
    reason: string;
  }>;
  triggeredBy: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface ProviderHealthDto {
  provider: string;
  jobType: "EQUITIES_ETF" | "CRYPTO" | "FX" | "FULL";
  lastStatus: "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED" | "NEVER_RUN";
  lastRunAt: string | null;
  fetchedCount: number;
  failedCount: number;
}

export interface AdminDataHealthDto {
  activeDistinctTickers: number;
  totalCatalogInstruments: number;
  freshQuotesCount: number;
  staleQuotesCount: number;
  staleTickers: Array<{
    instrumentId: string;
    ticker: string;
    mic: string;
    lastAsOf: string | null;
  }>;
  latestFxAsOf: string | null;
  providers: ProviderHealthDto[];
  recentJobs: SyncJobDto[];
}

export const AdminUserListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: UserStatusSchema.optional(),
  tier: UserTierSchema.optional(),
});
export type AdminUserListQuery = z.infer<typeof AdminUserListQuerySchema>;

/**
 * Privacy-by-Design User Governance DTO:
 * Strictly non-portfolio metadata only. Zero account/holding/transaction fields.
 */
export interface AdminUserDto {
  id: string;
  email: string;
  name: string;
  role: z.infer<typeof UserRoleSchema>;
  status: z.infer<typeof UserStatusSchema>;
  tier: z.infer<typeof UserTierSchema>;
  planTier: z.infer<typeof UserTierSchema>;
  createdAt: string;
}

export const AdminUserUpdateSchema = z
  .object({
    status: UserStatusSchema.optional(),
    tier: UserTierSchema.optional(),
    planTier: UserTierSchema.optional(),
    role: UserRoleSchema.optional(),
  })
  .transform((raw) => ({
    status: raw.status,
    tier: raw.tier ?? raw.planTier,
    role: raw.role,
  }))
  .refine(
    (val) =>
      val.status !== undefined ||
      val.tier !== undefined ||
      val.role !== undefined,
    {
      message: "At least one governance field (status, tier/planTier, role) must be provided",
    }
  );
export interface AdminUserUpdateInput {
  status?: z.infer<typeof UserStatusSchema>;
  tier?: z.infer<typeof UserTierSchema>;
  role?: z.infer<typeof UserRoleSchema>;
}

export const AdminInviteCreateSchema = z.object({
  maxUses: z.coerce.number().int().min(1).max(100).default(1),
  expiresInDays: z.coerce.number().int().min(1).max(365).optional(),
  expiresAt: z.string().datetime().optional(),
  note: z.string().trim().max(200).optional(),
});
export type AdminInviteCreateInput = z.infer<typeof AdminInviteCreateSchema>;

export interface AdminInviteDto {
  id: string;
  codePrefix: string;
  maxUses: number;
  usedCount: number;
  status: "ACTIVE" | "EXHAUSTED" | "EXPIRED" | "REVOKED";
  expiresAt: string | null;
  revokedAt: string | null;
  consumedAt: string | null;
  note: string | null;
  createdAt: string;
}

export interface AdminInviteCreatedDto {
  invite: AdminInviteDto;
  /** Plaintext invite code returned ONCE at creation time; only SHA-256 hash is stored. */
  plaintextCode: string;
}

export const AdminAuditLogQuerySchema = z.object({
  action: z.string().trim().max(64).optional(),
  targetType: z.string().trim().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
});
export type AdminAuditLogQuery = z.infer<typeof AdminAuditLogQuerySchema>;

export interface AdminAuditLogDto {
  id: string;
  adminUserId: string;
  adminEmail: string | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  correlationId: string | null;
  createdAt: string;
}

export interface AdminAuditLogPageDto {
  items: AdminAuditLogDto[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export const AdminIdParamSchema = z.object({
  id: UuidSchema,
});
