import { z } from "zod";
import { CurrencyCodeSchema, UuidSchema } from "@/lib/contracts/common";

export const SyncJobTypeSchema = z.enum([
  "EQUITIES_ETF",
  "CRYPTO",
  "FX",
  "FULL",
]);
export type SyncJobType = z.infer<typeof SyncJobTypeSchema>;

export const SyncJobStatusSchema = z.enum([
  "RUNNING",
  "SUCCESS",
  "PARTIAL",
  "FAILED",
]);
export type SyncJobStatus = z.infer<typeof SyncJobStatusSchema>;

export const IsoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be formatted as YYYY-MM-DD");

export const FxRateQuerySchema = z.object({
  currency: CurrencyCodeSchema,
  quote: CurrencyCodeSchema.default("PLN"),
  date: IsoDateSchema.optional(),
});
export type FxRateQuery = z.infer<typeof FxRateQuerySchema>;

export const QuotesQuerySchema = z.object({
  instrumentIds: z.array(UuidSchema).max(200).optional(),
});
export type QuotesQuery = z.infer<typeof QuotesQuerySchema>;

export const CronSyncRequestSchema = z.object({
  jobType: SyncJobTypeSchema.default("FULL"),
});
export type CronSyncRequest = z.infer<typeof CronSyncRequestSchema>;

export interface FxRateLookupResponse {
  baseCurrency: string;
  quoteCurrency: string;
  rate: string;
  rateDate: string;
  requestedDate: string;
  source: string;
  asOf: string;
  isFallbackDate: boolean;
  isStale: boolean;
}

export interface QuoteWithStaleness {
  instrumentId: string;
  ticker: string;
  mic: string;
  assetClass: string;
  price: string | null;
  currency: string;
  previousClose: string | null;
  changePct: string | null;
  asOf: string | null;
  source: string | null;
  isStale: boolean;
  ageMinutes: number | null;
  staleReason: "MISSING" | "EXCEEDED_THRESHOLD" | null;
}

export interface QuotesStatusSummary {
  hasStaleQuotes: boolean;
  staleCount: number;
  totalQuotes: number;
  oldestAsOf: string | null;
  latestAsOf: string | null;
  equityStaleThresholdMinutes: number;
  cryptoStaleThresholdMinutes: number;
  fxStaleThresholdHours: number;
}

export interface SyncRunSummary {
  jobId: string;
  jobType: SyncJobType;
  status: SyncJobStatus;
  activeInstrumentCount: number;
  fetchedQuotesCount: number;
  failedQuotesCount: number;
  fetchedFxCount: number;
  failedFxCount: number;
  failedTickers: Array<{ instrumentId: string; symbol: string; reason: string }>;
  startedAt: string;
  finishedAt: string;
}
