import { z } from "zod";
import type { HoldingDto } from "@/features/ledger/contracts";
import {
  type AssetClass,
  AssetClassSchema,
  CurrencyCodeSchema,
  type MarketMic,
  MarketMicSchema,
  UuidSchema,
} from "@/lib/contracts/common";

export const AllocationDimensionSchema = z.enum([
  "assetClass",
  "mic",
  "exposureRegion",
  "currency",
  "account",
]);
export type AllocationDimension = z.infer<typeof AllocationDimensionSchema>;

export const AnalyticsSummaryQuerySchema = z.object({
  accountId: z.union([z.literal("all"), UuidSchema]).optional().default("all"),
  assetClass: AssetClassSchema.optional(),
  mic: MarketMicSchema.optional(),
  exposureRegion: z.string().trim().min(1).max(80).optional(),
  currency: CurrencyCodeSchema.optional(),
  tagId: UuidSchema.optional(),
});
export type AnalyticsSummaryQuery = z.infer<typeof AnalyticsSummaryQuerySchema>;

export interface AllocationSliceDto {
  key: string;
  label: string;
  valueBase: string;
  weightPct: string;
  count: number;
  colorIndex: 1 | 2 | 3 | 4 | 5 | 6;
}

export interface AnalyticsStaleItemDto {
  instrumentId: string;
  ticker: string;
  quoteStatus: "fresh" | "stale" | "missing";
  quoteAsOf: string | null;
  fxStatus: "peg" | "fresh" | "stale" | "missing";
  fxAsOf: string | null;
}

export interface AnalyticsKpisDto {
  totalMarketValueBase: string;
  totalCostBasisBase: string;
  totalUnrealizedPnlBase: string;
  totalUnrealizedPnlPct: string | null;
  totalUnrealizedPriceReturnBase: string;
  totalUnrealizedPriceReturnPct: string | null;
  totalUnrealizedFxImpactBase: string;
  totalUnrealizedFxImpactPct: string | null;
  totalRealizedPnlBase: string;
  totalRealizedPnlPct: string | null;
  totalNetDividendsBase: string;
  openPositionsCount: number;
  closedPositionsCount: number;
}

export interface AnalyticsSummaryDto {
  baseCurrency: string;
  filters: {
    accountId: string;
    assetClass?: AssetClass;
    mic?: MarketMic;
    exposureRegion?: string;
    currency?: string;
    tagId?: string;
  };
  kpis: AnalyticsKpisDto;
  allocations: Record<AllocationDimension, AllocationSliceDto[]>;
  stale: {
    hasStaleData: boolean;
    staleCount: number;
    oldestQuoteAt: string | null;
    items: AnalyticsStaleItemDto[];
  };
  topHoldings: HoldingDto[];
  availableFilters: {
    exposureRegions: string[];
    currencies: string[];
  };
}
