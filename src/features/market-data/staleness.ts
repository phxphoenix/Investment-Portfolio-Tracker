import Decimal from "decimal.js";

export const MarketDecimal = Decimal.clone({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

export const EQUITY_STALE_THRESHOLD_MINUTES = 60;
export const CRYPTO_STALE_THRESHOLD_MINUTES = 30;
export const FX_STALE_THRESHOLD_HOURS = 96;

export interface StalenessResult {
  isStale: boolean;
  ageMinutes: number | null;
  thresholdMinutes: number;
  reason: "MISSING" | "EXCEEDED_THRESHOLD" | null;
}

export function getStaleThresholdMinutes(assetClass: string): number {
  if (assetClass === "CRYPTO") {
    return CRYPTO_STALE_THRESHOLD_MINUTES;
  }
  return EQUITY_STALE_THRESHOLD_MINUTES;
}

export function evaluateQuoteStaleness(
  asOf: Date | string | null | undefined,
  assetClass: string,
  now: Date = new Date()
): StalenessResult {
  const thresholdMinutes = getStaleThresholdMinutes(assetClass);
  if (!asOf) {
    return {
      isStale: true,
      ageMinutes: null,
      thresholdMinutes,
      reason: "MISSING",
    };
  }
  const asOfDate = asOf instanceof Date ? asOf : new Date(asOf);
  if (Number.isNaN(asOfDate.getTime())) {
    return {
      isStale: true,
      ageMinutes: null,
      thresholdMinutes,
      reason: "MISSING",
    };
  }

  const diffMs = Math.max(0, now.getTime() - asOfDate.getTime());
  const ageMinutes = Math.floor(diffMs / 60_000);
  if (ageMinutes > thresholdMinutes) {
    return {
      isStale: true,
      ageMinutes,
      thresholdMinutes,
      reason: "EXCEEDED_THRESHOLD",
    };
  }

  return {
    isStale: false,
    ageMinutes,
    thresholdMinutes,
    reason: null,
  };
}

export function evaluateFxStaleness(
  asOf: Date | string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!asOf) return true;
  const asOfDate = asOf instanceof Date ? asOf : new Date(asOf);
  if (Number.isNaN(asOfDate.getTime())) return true;
  const diffHours = (now.getTime() - asOfDate.getTime()) / 3_600_000;
  return diffHours > FX_STALE_THRESHOLD_HOURS;
}

export function formatDecimal8(value: Decimal.Value): string {
  return new MarketDecimal(value).toFixed(8);
}

export function formatDecimal4(value: Decimal.Value): string {
  return new MarketDecimal(value).toFixed(4);
}
