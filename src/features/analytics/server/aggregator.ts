import type {
  AllocationDimension,
  AllocationSliceDto,
  AnalyticsStaleItemDto,
  AnalyticsSummaryDto,
  AnalyticsSummaryQuery,
} from "@/features/analytics/contracts";
import { ASSET_CLASS_LABELS, MIC_LABELS } from "@/features/analytics/format";
import type {
  HoldingDto,
  HoldingsSummaryResponseDto,
} from "@/features/ledger/contracts";
import {
  formatScale,
  HUNDRED,
  type LedgerDecimalValue,
  toDecimal,
  ZERO,
} from "@/features/ledger/server/decimal-math";

interface RawBucket {
  key: string;
  label: string;
  valueBase: LedgerDecimalValue;
  count: number;
}

function normalizeBucketsTo100(
  buckets: RawBucket[],
  totalMarketValueBase: LedgerDecimalValue
): AllocationSliceDto[] {
  const nonZero = buckets
    .filter((b) => b.valueBase.gt(ZERO))
    .sort((a, b) => {
      const diff = b.valueBase.comparedTo(a.valueBase);
      if (diff !== 0) return diff;
      return a.label.localeCompare(b.label);
    });

  if (nonZero.length === 0 || !totalMarketValueBase.gt(ZERO)) {
    return [];
  }

  // Largest-remainder normalization in basis points (100.00% === 10000 bp)
  const exactBps = nonZero.map((bucket) => {
    const exact = bucket.valueBase
      .div(totalMarketValueBase)
      .mul(10000);
    const floored = exact.floor().toNumber();
    const remainder = exact.minus(floored).toNumber();
    return { bucket, floored, remainder };
  });

  let bpSum = exactBps.reduce((sum, entry) => sum + entry.floored, 0);
  const remainingBp = 10000 - bpSum;

  const byRemainder = exactBps
    .map((entry, idx) => ({ idx, remainder: entry.remainder }))
    .sort((a, b) => b.remainder - a.remainder || a.idx - b.idx);

  for (let i = 0; i < remainingBp && i < byRemainder.length; i += 1) {
    const target = exactBps[byRemainder[i]!.idx];
    if (target) {
      target.floored += 1;
      bpSum += 1;
    }
  }
  if (remainingBp < 0) {
    // Defensive guard if floating floor ever overshot (should never happen)
    const target = exactBps[0];
    if (target) {
      target.floored += 10000 - bpSum;
    }
  }

  return exactBps.map((entry, idx) => {
    const colorIndex = (((idx % 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6);
    const weightDec = toDecimal(entry.floored).div(HUNDRED);
    return {
      key: entry.bucket.key,
      label: entry.bucket.label,
      valueBase: formatScale(entry.bucket.valueBase, 4),
      weightPct: formatScale(weightDec, 2),
      count: entry.bucket.count,
      colorIndex,
    };
  });
}

function buildDimensionAllocations(
  openHoldings: readonly HoldingDto[],
  totalMarketValueBase: LedgerDecimalValue
): Record<AllocationDimension, AllocationSliceDto[]> {
  const byAssetClass = new Map<string, RawBucket>();
  const byMic = new Map<string, RawBucket>();
  const byExposure = new Map<string, RawBucket>();
  const byCurrency = new Map<string, RawBucket>();
  const byAccount = new Map<string, RawBucket>();

  function addToBucket(
    map: Map<string, RawBucket>,
    key: string,
    label: string,
    value: LedgerDecimalValue
  ) {
    const existing = map.get(key);
    if (existing) {
      existing.valueBase = existing.valueBase.plus(value);
      existing.count += 1;
    } else {
      map.set(key, { key, label, valueBase: value, count: 1 });
    }
  }

  for (const h of openHoldings) {
    const mv = toDecimal(h.marketValueBase);
    if (!mv.gt(ZERO)) continue;

    addToBucket(
      byAssetClass,
      h.effectiveAssetClass,
      ASSET_CLASS_LABELS[h.effectiveAssetClass] ?? h.effectiveAssetClass,
      mv
    );
    addToBucket(byMic, h.mic, MIC_LABELS[h.mic] ?? h.mic, mv);
    addToBucket(
      byExposure,
      h.effectiveExposureRegion,
      h.effectiveExposureRegion,
      mv
    );
    addToBucket(byCurrency, h.currency, h.currency, mv);

    for (const acc of h.accounts) {
      const accMv = toDecimal(acc.marketValueBase);
      if (accMv.gt(ZERO)) {
        addToBucket(byAccount, acc.accountId, acc.accountName, accMv);
      }
    }
  }

  return {
    assetClass: normalizeBucketsTo100([...byAssetClass.values()], totalMarketValueBase),
    mic: normalizeBucketsTo100([...byMic.values()], totalMarketValueBase),
    exposureRegion: normalizeBucketsTo100([...byExposure.values()], totalMarketValueBase),
    currency: normalizeBucketsTo100([...byCurrency.values()], totalMarketValueBase),
    account: normalizeBucketsTo100([...byAccount.values()], totalMarketValueBase),
  };
}

function computeOldestStaleTimestamp(
  staleItems: readonly AnalyticsStaleItemDto[]
): string | null {
  let oldestMs: number | null = null;
  let oldestIso: string | null = null;

  for (const item of staleItems) {
    const candidates: string[] = [];
    if (item.quoteStatus === "stale" && item.quoteAsOf) {
      candidates.push(item.quoteAsOf);
    }
    if (item.fxStatus === "stale" && item.fxAsOf) {
      candidates.push(item.fxAsOf);
    }
    for (const iso of candidates) {
      const ms = Date.parse(iso);
      if (!Number.isNaN(ms) && (oldestMs === null || ms < oldestMs)) {
        oldestMs = ms;
        oldestIso = iso;
      }
    }
  }

  return oldestIso;
}

export function aggregatePortfolioAnalytics(
  holdingsSummary: HoldingsSummaryResponseDto,
  filters: AnalyticsSummaryQuery
): AnalyticsSummaryDto {
  const openHoldings = holdingsSummary.items.filter((h) => h.status === "OPEN");
  const closedHoldings = holdingsSummary.items.filter(
    (h) => h.status === "CLOSED"
  );

  const totalMarketValueBase = toDecimal(holdingsSummary.totalMarketValueBase);
  const totalCostBasisBase = toDecimal(holdingsSummary.totalCostBasisBase);
  const totalUnrealizedPriceReturnBase = toDecimal(
    holdingsSummary.totalUnrealizedPriceReturnBase
  );
  const totalUnrealizedFxImpactBase = toDecimal(
    holdingsSummary.totalUnrealizedFxImpactBase
  );
  // Guarantee exact Price + FX === Total Unrealized identity
  const totalUnrealizedPnlBase = totalUnrealizedPriceReturnBase.plus(
    totalUnrealizedFxImpactBase
  );
  const totalRealizedPnlBase = toDecimal(holdingsSummary.totalRealizedPnlBase);
  const totalNetDividendsBase = toDecimal(
    holdingsSummary.totalNetDividendsBase
  );

  const hasCostBasis = totalCostBasisBase.gt(ZERO);
  const totalUnrealizedPnlPct = hasCostBasis
    ? formatScale(
        totalUnrealizedPnlBase.div(totalCostBasisBase).mul(HUNDRED),
        2
      )
    : null;
  const totalUnrealizedPriceReturnPct = hasCostBasis
    ? formatScale(
        totalUnrealizedPriceReturnBase.div(totalCostBasisBase).mul(HUNDRED),
        2
      )
    : null;
  const totalUnrealizedFxImpactPct = hasCostBasis
    ? formatScale(
        totalUnrealizedFxImpactBase.div(totalCostBasisBase).mul(HUNDRED),
        2
      )
    : null;
  const totalRealizedPnlPct = hasCostBasis
    ? formatScale(totalRealizedPnlBase.div(totalCostBasisBase).mul(HUNDRED), 2)
    : null;

  const allocations = buildDimensionAllocations(
    openHoldings,
    totalMarketValueBase
  );

  const staleItems: AnalyticsStaleItemDto[] = openHoldings
    .filter((h) => h.isStale)
    .map((h) => ({
      instrumentId: h.instrumentId,
      ticker: h.ticker,
      quoteStatus: h.quoteStatus,
      quoteAsOf: h.quoteAsOf,
      fxStatus: h.fxStatus,
      fxAsOf: h.fxAsOf,
    }));

  const exposureRegionSet = new Set<string>();
  const currencySet = new Set<string>();
  for (const h of holdingsSummary.items) {
    exposureRegionSet.add(h.effectiveExposureRegion);
    currencySet.add(h.currency);
  }

  return {
    baseCurrency: holdingsSummary.baseCurrency,
    filters: {
      accountId: filters.accountId,
      assetClass: filters.assetClass,
      mic: filters.mic,
      exposureRegion: filters.exposureRegion,
      currency: filters.currency,
      tagId: filters.tagId,
    },
    kpis: {
      totalMarketValueBase: formatScale(totalMarketValueBase, 4),
      totalCostBasisBase: formatScale(totalCostBasisBase, 4),
      totalUnrealizedPnlBase: formatScale(totalUnrealizedPnlBase, 4),
      totalUnrealizedPnlPct,
      totalUnrealizedPriceReturnBase: formatScale(
        totalUnrealizedPriceReturnBase,
        4
      ),
      totalUnrealizedPriceReturnPct,
      totalUnrealizedFxImpactBase: formatScale(totalUnrealizedFxImpactBase, 4),
      totalUnrealizedFxImpactPct,
      totalRealizedPnlBase: formatScale(totalRealizedPnlBase, 4),
      totalRealizedPnlPct,
      totalNetDividendsBase: formatScale(totalNetDividendsBase, 4),
      openPositionsCount: openHoldings.length,
      closedPositionsCount: closedHoldings.length,
    },
    allocations,
    stale: {
      hasStaleData: staleItems.length > 0,
      staleCount: staleItems.length,
      oldestQuoteAt: computeOldestStaleTimestamp(staleItems),
      items: staleItems,
    },
    topHoldings: openHoldings.slice(0, 5),
    availableFilters: {
      exposureRegions: [...exposureRegionSet].sort((a, b) =>
        a.localeCompare(b)
      ),
      currencies: [...currencySet].sort((a, b) => a.localeCompare(b)),
    },
  };
}
