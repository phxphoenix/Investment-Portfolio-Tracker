import type {
  HoldingAccountSliceDto,
  HoldingDto,
  HoldingsSummaryResponseDto,
} from "@/features/ledger/contracts";
import {
  computeUnrealizedPnlDecomposition,
  formatQuantity,
  formatScale,
  HUNDRED,
  type LedgerDecimalValue,
  ONE,
  toDecimal,
  ZERO,
} from "@/features/ledger/server/decimal-math";
import {
  type LedgerEventInput,
  type LotReplayResult,
  replayAccountInstrumentLedger,
} from "@/features/ledger/server/lot-replay";
import type {
  AssetClass,
  BrokerType,
  MarketMic,
  TagColorToken,
} from "@/lib/contracts/common";

export const STALE_CRYPTO_MS = 30 * 60 * 1000;
export const STALE_EQUITY_MS = 24 * 60 * 60 * 1000;
export const STALE_FX_MS = 72 * 60 * 60 * 1000;

export interface HoldingsAccountInput {
  id: string;
  name: string;
  brokerType: BrokerType;
  currency: string;
}

export interface HoldingsInstrumentInput {
  id: string;
  ticker: string;
  isin: string | null;
  mic: MarketMic;
  name: string;
  assetClass: AssetClass;
  listingCountry: string;
  exposureRegion: string;
  currency: string;
}

export interface HoldingsQuoteInput {
  instrumentId: string;
  price: string;
  currency: string;
  previousClose: string | null;
  changePct: string | null;
  asOf: Date | string;
  source: string;
}

export interface HoldingsFxInput {
  baseCurrency: string;
  quoteCurrency: string;
  rate: string;
  rateDate: string;
  asOf: Date | string;
  source: string;
}

export interface HoldingsOverrideInput {
  instrumentId: string;
  aliasName: string | null;
  overrideAssetClass: AssetClass | null;
  overrideExposureRegion: string | null;
}

export interface HoldingsTagInput {
  id: string;
  name: string;
  colorToken: TagColorToken;
}

export interface HoldingsComputationInput {
  baseCurrency: string;
  now?: Date;
  accounts: HoldingsAccountInput[];
  instruments: HoldingsInstrumentInput[];
  transactions: LedgerEventInput[];
  quotes: HoldingsQuoteInput[];
  fxRates: HoldingsFxInput[];
  overrides: HoldingsOverrideInput[];
  tagsByInstrument: Record<string, HoldingsTagInput[]>;
}

export interface HoldingsFilterInput {
  accountId: string;
  effectiveStatus: "open" | "closed" | "all";
  assetClass?: AssetClass;
  mic?: MarketMic;
  exposureRegion?: string;
  currency?: string;
  tagId?: string;
}

interface ResolvedFx {
  rate: LedgerDecimalValue;
  status: "peg" | "fresh" | "stale" | "missing";
  asOf: string | null;
  source: string | null;
  isStale: boolean;
}

function toEpochMs(value: Date | string): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

function toIso(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function resolveFxRate(
  fromCurrency: string,
  toCurrency: string,
  fxMap: Map<string, HoldingsFxInput>,
  fallbackRate: LedgerDecimalValue,
  nowMs: number
): ResolvedFx {
  const from = fromCurrency.trim().toUpperCase();
  const to = toCurrency.trim().toUpperCase();

  if (from === to) {
    return {
      rate: ONE,
      status: "peg",
      asOf: null,
      source: "PARITY",
      isStale: false,
    };
  }

  const direct = fxMap.get(`${from}->${to}`);
  if (direct) {
    const isStale = nowMs - toEpochMs(direct.asOf) > STALE_FX_MS;
    return {
      rate: toDecimal(direct.rate),
      status: isStale ? "stale" : "fresh",
      asOf: toIso(direct.asOf),
      source: direct.source,
      isStale,
    };
  }

  const inverse = fxMap.get(`${to}->${from}`);
  if (inverse) {
    const invRate = toDecimal(inverse.rate);
    if (invRate.gt(ZERO)) {
      const isStale = nowMs - toEpochMs(inverse.asOf) > STALE_FX_MS;
      return {
        rate: ONE.div(invRate),
        status: isStale ? "stale" : "fresh",
        asOf: toIso(inverse.asOf),
        source: inverse.source,
        isStale,
      };
    }
  }

  if (to !== "PLN" && from !== "PLN") {
    const fromPln = fxMap.get(`${from}->PLN`);
    const toPln = fxMap.get(`${to}->PLN`);
    if (fromPln && toPln) {
      const toPlnDec = toDecimal(toPln.rate);
      if (toPlnDec.gt(ZERO)) {
        const minAsOfMs = Math.min(
          toEpochMs(fromPln.asOf),
          toEpochMs(toPln.asOf)
        );
        const isStale = nowMs - minAsOfMs > STALE_FX_MS;
        return {
          rate: toDecimal(fromPln.rate).div(toPlnDec),
          status: isStale ? "stale" : "fresh",
          asOf: new Date(minAsOfMs).toISOString(),
          source: `${fromPln.source}/${toPln.source}`,
          isStale,
        };
      }
    }
  }

  return {
    rate: fallbackRate.gt(ZERO) ? fallbackRate : ONE,
    status: "missing",
    asOf: null,
    source: null,
    isStale: true,
  };
}

function buildFxLookupMap(
  fxRates: readonly HoldingsFxInput[]
): Map<string, HoldingsFxInput> {
  const map = new Map<string, HoldingsFxInput>();
  for (const row of fxRates) {
    const key = `${row.baseCurrency.trim().toUpperCase()}->${row.quoteCurrency.trim().toUpperCase()}`;
    const existing = map.get(key);
    if (
      !existing ||
      row.rateDate > existing.rateDate ||
      (row.rateDate === existing.rateDate &&
        toEpochMs(row.asOf) > toEpochMs(existing.asOf))
    ) {
      map.set(key, row);
    }
  }
  return map;
}

interface PendingHoldingItem {
  dto: Omit<HoldingDto, "weightPct">;
  marketValueBaseDec: LedgerDecimalValue;
  costBasisBaseDec: LedgerDecimalValue;
  unrealizedPriceReturnBaseDec: LedgerDecimalValue;
  unrealizedFxImpactBaseDec: LedgerDecimalValue;
  unrealizedTotalPnlBaseDec: LedgerDecimalValue;
  realizedPnlBaseDec: LedgerDecimalValue;
  netDividendsBaseDec: LedgerDecimalValue;
}

export function computeHoldingsSummary(
  input: HoldingsComputationInput,
  filters: HoldingsFilterInput
): HoldingsSummaryResponseDto {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const baseCurrency = input.baseCurrency.trim().toUpperCase();

  const accountById = new Map(input.accounts.map((a) => [a.id, a]));
  const instrumentById = new Map(input.instruments.map((i) => [i.id, i]));
  const quoteByInstrument = new Map(
    input.quotes.map((q) => [q.instrumentId, q])
  );
  const overrideByInstrument = new Map(
    input.overrides.map((o) => [o.instrumentId, o])
  );
  const fxMap = buildFxLookupMap(input.fxRates);

  // 1. Group transactions by (accountId, instrumentId) and replay chronologically
  const buckets = new Map<string, LedgerEventInput[]>();
  for (const tx of input.transactions) {
    if (filters.accountId !== "all" && tx.accountId !== filters.accountId) {
      continue;
    }
    const key = `${tx.accountId}:${tx.instrumentId}`;
    const list = buckets.get(key);
    if (list) {
      list.push(tx);
    } else {
      buckets.set(key, [tx]);
    }
  }

  const replaysByInstrument = new Map<string, LotReplayResult[]>();
  for (const bucketEvents of buckets.values()) {
    const replay = replayAccountInstrumentLedger(bucketEvents);
    const list = replaysByInstrument.get(replay.instrumentId);
    if (list) {
      list.push(replay);
    } else {
      replaysByInstrument.set(replay.instrumentId, [replay]);
    }
  }

  // 2. Aggregate per instrument across selected account(s) & apply taxonomy filters
  const pendingItems: PendingHoldingItem[] = [];

  for (const [instrumentId, accountReplays] of replaysByInstrument.entries()) {
    const instrument = instrumentById.get(instrumentId);
    if (!instrument) continue;

    const override = overrideByInstrument.get(instrumentId);
    const displayName = override?.aliasName?.trim() || instrument.name;
    const effectiveAssetClass =
      override?.overrideAssetClass ?? instrument.assetClass;
    const effectiveExposureRegion =
      override?.overrideExposureRegion?.trim() || instrument.exposureRegion;
    const tags = [...(input.tagsByInstrument[instrumentId] ?? [])].sort((a, b) =>
      a.name.localeCompare(b.name)
    );

    if (filters.assetClass && effectiveAssetClass !== filters.assetClass) {
      continue;
    }
    if (filters.mic && instrument.mic !== filters.mic) {
      continue;
    }
    if (
      filters.exposureRegion &&
      effectiveExposureRegion.trim().toLowerCase() !==
        filters.exposureRegion.trim().toLowerCase()
    ) {
      continue;
    }
    if (
      filters.currency &&
      instrument.currency.toUpperCase() !== filters.currency.toUpperCase()
    ) {
      continue;
    }
    if (filters.tagId && !tags.some((t) => t.id === filters.tagId)) {
      continue;
    }

    let openQty = ZERO;
    let costBasisNative = ZERO;
    let costBasisBase = ZERO;
    let capitalRealizedPnlNative = ZERO;
    let capitalRealizedPnlBase = ZERO;
    let dividendsGrossNative = ZERO;
    let dividendsGrossBase = ZERO;
    let whtNative = ZERO;
    let whtBase = ZERO;
    let netDividendsNative = ZERO;
    let netDividendsBase = ZERO;
    let feesNative = ZERO;
    let feesBase = ZERO;
    let tradingFeesNative = ZERO;
    let tradingFeesBase = ZERO;
    let realizedPnlNative = ZERO;
    let realizedPnlBase = ZERO;
    let fallbackTxFxRate: LedgerDecimalValue | null = null;

    for (const r of accountReplays) {
      openQty = openQty.plus(r.openQty);
      costBasisNative = costBasisNative.plus(r.costBasisNative);
      costBasisBase = costBasisBase.plus(r.costBasisBase);
      capitalRealizedPnlNative = capitalRealizedPnlNative.plus(
        r.capitalRealizedPnlNative
      );
      capitalRealizedPnlBase = capitalRealizedPnlBase.plus(
        r.capitalRealizedPnlBase
      );
      dividendsGrossNative = dividendsGrossNative.plus(r.dividendsGrossNative);
      dividendsGrossBase = dividendsGrossBase.plus(r.dividendsGrossBase);
      whtNative = whtNative.plus(r.whtNative);
      whtBase = whtBase.plus(r.whtBase);
      netDividendsNative = netDividendsNative.plus(r.netDividendsNative);
      netDividendsBase = netDividendsBase.plus(r.netDividendsBase);
      feesNative = feesNative.plus(r.feesNative);
      feesBase = feesBase.plus(r.feesBase);
      tradingFeesNative = tradingFeesNative.plus(r.tradingFeesNative);
      tradingFeesBase = tradingFeesBase.plus(r.tradingFeesBase);
      realizedPnlNative = realizedPnlNative.plus(r.realizedPnlNative);
      realizedPnlBase = realizedPnlBase.plus(r.realizedPnlBase);
      if (r.lastTransactionFxRate) {
        fallbackTxFxRate = r.lastTransactionFxRate;
      }
    }

    const isOpen = openQty.gt(ZERO);
    if (filters.effectiveStatus === "open" && !isOpen) continue;
    if (filters.effectiveStatus === "closed" && isOpen) continue;

    const avgCostNative = isOpen ? costBasisNative.div(openQty) : ZERO;
    const avgCostBase = isOpen ? costBasisBase.div(openQty) : ZERO;
    const avgFxRate = costBasisNative.gt(ZERO)
      ? costBasisBase.div(costBasisNative)
      : (fallbackTxFxRate ?? ONE);

    const quote = quoteByInstrument.get(instrumentId);
    const fxResolved = resolveFxRate(
      instrument.currency,
      baseCurrency,
      fxMap,
      avgFxRate,
      nowMs
    );

    let currentPriceNative: LedgerDecimalValue | null = null;
    let valuationPriceNative = ZERO;
    let valuationSource: "MARKET_QUOTE" | "COST_FALLBACK" = "COST_FALLBACK";
    let quoteStatus: "fresh" | "stale" | "missing" = "missing";
    let quoteIsStale = true;
    let quoteAsOf: string | null = null;
    let quoteSource: string | null = null;
    let previousCloseNative: string | null = null;
    let dailyChangePct: string | null = null;

    if (quote) {
      let quotePrice = toDecimal(quote.price);
      if (quote.currency.toUpperCase() !== instrument.currency.toUpperCase()) {
        const quoteToInstrFx = resolveFxRate(
          quote.currency,
          instrument.currency,
          fxMap,
          ONE,
          nowMs
        );
        quotePrice = quotePrice.mul(quoteToInstrFx.rate);
      }
      currentPriceNative = quotePrice;
      valuationPriceNative = quotePrice;
      valuationSource = "MARKET_QUOTE";
      const staleLimitMs =
        instrument.assetClass === "CRYPTO" || instrument.mic === "CRYPTO"
          ? STALE_CRYPTO_MS
          : STALE_EQUITY_MS;
      quoteIsStale = nowMs - toEpochMs(quote.asOf) > staleLimitMs;
      quoteStatus = quoteIsStale ? "stale" : "fresh";
      quoteAsOf = toIso(quote.asOf);
      quoteSource = quote.source;
      previousCloseNative = quote.previousClose
        ? formatScale(quote.previousClose, 4)
        : null;
      dailyChangePct = quote.changePct ? formatScale(quote.changePct, 2) : null;
    } else if (isOpen) {
      valuationPriceNative = avgCostNative;
    }

    const totalDecomp = computeUnrealizedPnlDecomposition({
      quantity: openQty,
      costBasisNative,
      costBasisBase,
      currentPriceNative: valuationPriceNative,
      currentFxRate: fxResolved.rate,
    });

    const accountSlices: HoldingAccountSliceDto[] = accountReplays
      .map((r) => {
        const acc = accountById.get(r.accountId);
        const sliceDecomp = computeUnrealizedPnlDecomposition({
          quantity: r.openQty,
          costBasisNative: r.costBasisNative,
          costBasisBase: r.costBasisBase,
          currentPriceNative: valuationPriceNative,
          currentFxRate: fxResolved.rate,
        });
        return {
          accountId: r.accountId,
          accountName: acc?.name ?? "Unknown Account",
          brokerType: acc?.brokerType ?? "OTHER",
          quantity: formatQuantity(r.openQty),
          avgCostNative: formatScale(r.avgCostNative, 4),
          avgCostBase: formatScale(r.avgCostBase, 4),
          costBasisNative: formatScale(r.costBasisNative, 4),
          costBasisBase: formatScale(r.costBasisBase, 4),
          marketValueNative: formatScale(sliceDecomp.marketValueNative, 4),
          marketValueBase: formatScale(sliceDecomp.marketValueBase, 4),
          unrealizedPriceReturnBase: formatScale(
            sliceDecomp.priceReturnBase,
            4
          ),
          unrealizedFxImpactBase: formatScale(sliceDecomp.fxImpactBase, 4),
          unrealizedTotalPnlBase: formatScale(
            sliceDecomp.totalUnrealizedBase,
            4
          ),
          realizedPnlBase: formatScale(r.realizedPnlBase, 4),
          capitalRealizedPnlBase: formatScale(r.capitalRealizedPnlBase, 4),
          dividendsGrossBase: formatScale(r.dividendsGrossBase, 4),
          whtBase: formatScale(r.whtBase, 4),
          netDividendsBase: formatScale(r.netDividendsBase, 4),
          feesBase: formatScale(r.feesBase, 4),
        };
      })
      .sort((a, b) => a.accountName.localeCompare(b.accountName));

    const isStale = isOpen ? quoteIsStale || fxResolved.isStale : false;

    pendingItems.push({
      dto: {
        instrumentId: instrument.id,
        ticker: instrument.ticker,
        isin: instrument.isin,
        mic: instrument.mic,
        name: instrument.name,
        displayName,
        assetClass: instrument.assetClass,
        effectiveAssetClass,
        listingCountry: instrument.listingCountry,
        exposureRegion: instrument.exposureRegion,
        effectiveExposureRegion,
        currency: instrument.currency,
        status: isOpen ? "OPEN" : "CLOSED",
        quantity: formatQuantity(openQty),
        avgCostNative: formatScale(avgCostNative, 4),
        avgCostBase: formatScale(avgCostBase, 4),
        avgFxRate: formatScale(totalDecomp.avgFxRate, 8),
        costBasisNative: formatScale(costBasisNative, 4),
        costBasisBase: formatScale(costBasisBase, 4),
        currentPriceNative:
          currentPriceNative !== null
            ? formatScale(currentPriceNative, 4)
            : null,
        valuationPriceNative: formatScale(valuationPriceNative, 4),
        currentFxRate: formatScale(fxResolved.rate, 8),
        marketValueNative: formatScale(totalDecomp.marketValueNative, 4),
        marketValueBase: formatScale(totalDecomp.marketValueBase, 4),
        unrealizedPriceReturnBase: formatScale(totalDecomp.priceReturnBase, 4),
        unrealizedFxImpactBase: formatScale(totalDecomp.fxImpactBase, 4),
        unrealizedTotalPnlBase: formatScale(totalDecomp.totalUnrealizedBase, 4),
        unrealizedPriceReturnPct:
          totalDecomp.priceReturnPct !== null
            ? formatScale(totalDecomp.priceReturnPct, 2)
            : null,
        unrealizedFxImpactPct:
          totalDecomp.fxImpactPct !== null
            ? formatScale(totalDecomp.fxImpactPct, 2)
            : null,
        unrealizedTotalPnlPct:
          totalDecomp.totalUnrealizedPct !== null
            ? formatScale(totalDecomp.totalUnrealizedPct, 2)
            : null,
        realizedPnlBase: formatScale(realizedPnlBase, 4),
        capitalRealizedPnlBase: formatScale(capitalRealizedPnlBase, 4),
        dividendsGrossBase: formatScale(dividendsGrossBase, 4),
        whtBase: formatScale(whtBase, 4),
        netDividendsBase: formatScale(netDividendsBase, 4),
        feesBase: formatScale(feesBase, 4),
        tradingFeesBase: formatScale(tradingFeesBase, 4),
        valuationSource,
        quoteStatus,
        quoteAsOf,
        quoteSource,
        previousCloseNative,
        dailyChangePct,
        fxStatus: fxResolved.status,
        fxAsOf: fxResolved.asOf,
        fxSource: fxResolved.source,
        isStale,
        tags,
        accounts: accountSlices,
      },
      marketValueBaseDec: totalDecomp.marketValueBase,
      costBasisBaseDec: costBasisBase,
      unrealizedPriceReturnBaseDec: totalDecomp.priceReturnBase,
      unrealizedFxImpactBaseDec: totalDecomp.fxImpactBase,
      unrealizedTotalPnlBaseDec: totalDecomp.totalUnrealizedBase,
      realizedPnlBaseDec: realizedPnlBase,
      netDividendsBaseDec: netDividendsBase,
    });
  }

  let totalMarketValueBase = ZERO;
  let totalCostBasisBase = ZERO;
  let totalUnrealizedPnlBase = ZERO;
  let totalUnrealizedPriceReturnBase = ZERO;
  let totalUnrealizedFxImpactBase = ZERO;
  let totalRealizedPnlBase = ZERO;
  let totalNetDividendsBase = ZERO;
  let staleCount = 0;

  for (const item of pendingItems) {
    totalMarketValueBase = totalMarketValueBase.plus(item.marketValueBaseDec);
    totalCostBasisBase = totalCostBasisBase.plus(item.costBasisBaseDec);
    totalUnrealizedPnlBase = totalUnrealizedPnlBase.plus(
      item.unrealizedTotalPnlBaseDec
    );
    totalUnrealizedPriceReturnBase = totalUnrealizedPriceReturnBase.plus(
      item.unrealizedPriceReturnBaseDec
    );
    totalUnrealizedFxImpactBase = totalUnrealizedFxImpactBase.plus(
      item.unrealizedFxImpactBaseDec
    );
    totalRealizedPnlBase = totalRealizedPnlBase.plus(item.realizedPnlBaseDec);
    totalNetDividendsBase = totalNetDividendsBase.plus(
      item.netDividendsBaseDec
    );
    if (item.dto.isStale) {
      staleCount += 1;
    }
  }

  pendingItems.sort((a, b) => {
    const mvDiff = b.marketValueBaseDec.comparedTo(a.marketValueBaseDec);
    if (mvDiff !== 0) return mvDiff;
    const realDiff = b.realizedPnlBaseDec.comparedTo(a.realizedPnlBaseDec);
    if (realDiff !== 0) return realDiff;
    return a.dto.ticker.localeCompare(b.dto.ticker);
  });

  const items: HoldingDto[] = pendingItems.map((item) => {
    const weightPct =
      totalMarketValueBase.gt(ZERO) && item.dto.status === "OPEN"
        ? formatScale(
            item.marketValueBaseDec.div(totalMarketValueBase).mul(HUNDRED),
            2
          )
        : "0.00";
    return {
      ...item.dto,
      weightPct,
    };
  });

  return {
    baseCurrency,
    accountId: filters.accountId,
    status: filters.effectiveStatus,
    totalMarketValueBase: formatScale(totalMarketValueBase, 4),
    totalCostBasisBase: formatScale(totalCostBasisBase, 4),
    totalUnrealizedPnlBase: formatScale(totalUnrealizedPnlBase, 4),
    totalUnrealizedPriceReturnBase: formatScale(
      totalUnrealizedPriceReturnBase,
      4
    ),
    totalUnrealizedFxImpactBase: formatScale(totalUnrealizedFxImpactBase, 4),
    totalRealizedPnlBase: formatScale(totalRealizedPnlBase, 4),
    totalNetDividendsBase: formatScale(totalNetDividendsBase, 4),
    hasStaleData: staleCount > 0,
    staleCount,
    items,
  };
}
