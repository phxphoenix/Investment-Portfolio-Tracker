import {
  formatDecimal4,
  formatDecimal8,
  MarketDecimal,
} from "../staleness";
import { fetchWithRetry, mapWithConcurrency } from "./http-client";
import type {
  AdapterBatchResult,
  HttpClientOptions,
  MarketDataProvider,
  MarketInstrumentTarget,
  NormalizedQuote,
} from "./types";

const COINGECKO_BASE_URL = "https://api.coingecko.com/api/v3/simple/price";
const BINANCE_BASE_URL = "https://api.binance.com/api/v3/ticker/24hr";
const DEFAULT_CONCURRENCY = 4;

type CoinGeckoPriceEntry = {
  usd?: number;
  usd_24h_change?: number;
  last_updated_at?: number;
};

interface BinanceTicker24hr {
  symbol?: string;
  lastPrice?: string;
  prevClosePrice?: string;
  priceChangePercent?: string;
  closeTime?: number;
}

function resolveCoinGeckoId(instrument: MarketInstrumentTarget): string | null {
  const mapped = instrument.providerSymbolMap.coingecko?.trim().toLowerCase();
  return mapped && mapped.length > 0 ? mapped : null;
}

function resolveBinanceSymbol(instrument: MarketInstrumentTarget): string {
  const mapped = instrument.providerSymbolMap.binance?.trim().toUpperCase();
  if (mapped) return mapped;
  const base = instrument.ticker.split("-")[0]?.trim().toUpperCase() ?? instrument.ticker;
  return `${base}USDT`;
}

export interface CryptoMarketAdapterOptions extends HttpClientOptions {
  concurrency?: number;
}

export class CryptoMarketAdapter implements MarketDataProvider {
  public readonly name = "crypto_composite";
  private readonly options: CryptoMarketAdapterOptions;

  constructor(options: CryptoMarketAdapterOptions = {}) {
    this.options = options;
  }

  supports(instrument: MarketInstrumentTarget): boolean {
    return instrument.assetClass === "CRYPTO" || instrument.mic === "CRYPTO";
  }

  async fetchQuotes(
    instruments: MarketInstrumentTarget[]
  ): Promise<AdapterBatchResult<NormalizedQuote>> {
    if (instruments.length === 0) {
      return { succeeded: [], failed: [] };
    }

    const succeeded: NormalizedQuote[] = [];
    const failed: AdapterBatchResult<NormalizedQuote>["failed"] = [];
    const fallbackTargets: MarketInstrumentTarget[] = [];

    // 1. Primary: Batched CoinGecko request
    const cgEligible = instruments
      .map((inst) => ({ inst, cgId: resolveCoinGeckoId(inst) }))
      .filter((x): x is { inst: MarketInstrumentTarget; cgId: string } => x.cgId !== null);

    const noCgTargets = instruments.filter((inst) => resolveCoinGeckoId(inst) === null);
    fallbackTargets.push(...noCgTargets);

    if (cgEligible.length > 0) {
      const uniqueIds = Array.from(new Set(cgEligible.map((x) => x.cgId)));
      const url = `${COINGECKO_BASE_URL}?ids=${encodeURIComponent(
        uniqueIds.join(",")
      )}&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true`;

      try {
        const response = await fetchWithRetry(url, {
          ...this.options,
          headers: { Accept: "application/json" },
        });

        if (response.ok) {
          const payload = (await response.json()) as Record<
            string,
            CoinGeckoPriceEntry | undefined
          >;

          for (const { inst, cgId } of cgEligible) {
            const entry = payload[cgId];
            if (
              entry &&
              typeof entry.usd === "number" &&
              Number.isFinite(entry.usd) &&
              entry.usd >= 0
            ) {
              const priceDec = new MarketDecimal(entry.usd);
              const changePct =
                typeof entry.usd_24h_change === "number" &&
                Number.isFinite(entry.usd_24h_change)
                  ? formatDecimal4(entry.usd_24h_change)
                  : null;
              const asOf =
                typeof entry.last_updated_at === "number" &&
                Number.isFinite(entry.last_updated_at)
                  ? new Date(entry.last_updated_at * 1_000)
                  : new Date();

              succeeded.push({
                instrumentId: inst.instrumentId,
                price: formatDecimal8(priceDec),
                currency: "USD",
                previousClose: null,
                changePct,
                asOf,
                source: "coingecko",
              });
            } else {
              fallbackTargets.push(inst);
            }
          }
        } else {
          // CoinGecko rate-limited or errored -> fall back to Binance for all
          fallbackTargets.push(...cgEligible.map((x) => x.inst));
        }
      } catch {
        fallbackTargets.push(...cgEligible.map((x) => x.inst));
      }
    }

    // 2. Fallback: Binance Public API for any remaining instruments
    if (fallbackTargets.length > 0) {
      const concurrency = this.options.concurrency ?? DEFAULT_CONCURRENCY;
      await mapWithConcurrency(fallbackTargets, concurrency, async (inst) => {
        const symbol = resolveBinanceSymbol(inst);
        const url = `${BINANCE_BASE_URL}?symbol=${encodeURIComponent(symbol)}`;

        try {
          const response = await fetchWithRetry(url, {
            ...this.options,
            headers: { Accept: "application/json" },
          });

          if (!response.ok) {
            failed.push({
              id: inst.instrumentId,
              symbol,
              reason: `Binance HTTP ${response.status}`,
            });
            return;
          }

          const payload = (await response.json()) as BinanceTicker24hr;
          if (!payload.lastPrice || !/^\d+(\.\d+)?$/.test(payload.lastPrice)) {
            failed.push({
              id: inst.instrumentId,
              symbol,
              reason: "Missing or invalid Binance lastPrice",
            });
            return;
          }

          const priceDec = new MarketDecimal(payload.lastPrice);
          const prevCloseDec =
            payload.prevClosePrice && /^\d+(\.\d+)?$/.test(payload.prevClosePrice)
              ? new MarketDecimal(payload.prevClosePrice)
              : null;
          const changePct =
            payload.priceChangePercent &&
            /^-?\d+(\.\d+)?$/.test(payload.priceChangePercent)
              ? formatDecimal4(payload.priceChangePercent)
              : null;
          const asOf =
            typeof payload.closeTime === "number" &&
            Number.isFinite(payload.closeTime)
              ? new Date(payload.closeTime)
              : new Date();

          succeeded.push({
            instrumentId: inst.instrumentId,
            price: formatDecimal8(priceDec),
            currency: "USD",
            previousClose: prevCloseDec ? formatDecimal8(prevCloseDec) : null,
            changePct,
            asOf,
            source: "binance",
          });
        } catch (err) {
          failed.push({
            id: inst.instrumentId,
            symbol,
            reason: err instanceof Error ? err.message : "Binance fetch error",
          });
        }
      });
    }

    return { succeeded, failed };
  }
}
