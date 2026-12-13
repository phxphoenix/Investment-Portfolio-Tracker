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

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        currency?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketTime?: number;
      };
    }> | null;
    error?: { code?: string; description?: string } | null;
  };
}

const YAHOO_BASE_URL = "https://query1.finance.yahoo.com/v8/finance/chart";
const DEFAULT_CONCURRENCY = 4;

export function resolveYahooSymbol(instrument: MarketInstrumentTarget): string {
  const mapped = instrument.providerSymbolMap.yahoo?.trim();
  if (mapped) return mapped;

  const ticker = instrument.ticker.trim().toUpperCase();
  if (ticker.includes(".")) return ticker;

  switch (instrument.mic) {
    case "XWAR":
      return `${ticker}.WA`;
    case "XETR":
      return `${ticker}.DE`;
    case "XLON":
      return `${ticker}.L`;
    default:
      return ticker;
  }
}

export interface YahooFinanceAdapterOptions extends HttpClientOptions {
  concurrency?: number;
}

export class YahooFinanceAdapter implements MarketDataProvider {
  public readonly name = "yahoo_finance";
  private readonly options: YahooFinanceAdapterOptions;

  constructor(options: YahooFinanceAdapterOptions = {}) {
    this.options = options;
  }

  supports(instrument: MarketInstrumentTarget): boolean {
    return instrument.assetClass !== "CRYPTO" && instrument.mic !== "CRYPTO";
  }

  async fetchQuotes(
    instruments: MarketInstrumentTarget[]
  ): Promise<AdapterBatchResult<NormalizedQuote>> {
    const succeeded: NormalizedQuote[] = [];
    const failed: AdapterBatchResult<NormalizedQuote>["failed"] = [];

    const concurrency = this.options.concurrency ?? DEFAULT_CONCURRENCY;

    await mapWithConcurrency(instruments, concurrency, async (instrument) => {
      const symbol = resolveYahooSymbol(instrument);
      const url = `${YAHOO_BASE_URL}/${encodeURIComponent(symbol)}?interval=1d&range=5d`;

      try {
        const response = await fetchWithRetry(url, {
          ...this.options,
          headers: {
            Accept: "application/json",
            "User-Agent": "InvestmentPortfolioTracker/1.0",
          },
        });

        if (!response.ok) {
          failed.push({
            id: instrument.instrumentId,
            symbol,
            reason: `HTTP ${response.status}`,
          });
          return;
        }

        const payload = (await response.json()) as YahooChartResponse;
        const meta = payload.chart?.result?.[0]?.meta;
        if (
          !meta ||
          typeof meta.regularMarketPrice !== "number" ||
          !Number.isFinite(meta.regularMarketPrice) ||
          meta.regularMarketPrice < 0
        ) {
          failed.push({
            id: instrument.instrumentId,
            symbol,
            reason:
              payload.chart?.error?.description ??
              "Missing or invalid regularMarketPrice",
          });
          return;
        }

        const priceDec = new MarketDecimal(meta.regularMarketPrice);
        const rawPrevClose = meta.chartPreviousClose ?? meta.previousClose;
        const prevCloseDec =
          typeof rawPrevClose === "number" &&
          Number.isFinite(rawPrevClose) &&
          rawPrevClose > 0
            ? new MarketDecimal(rawPrevClose)
            : null;

        const changePct = prevCloseDec
          ? formatDecimal4(priceDec.minus(prevCloseDec).div(prevCloseDec).mul(100))
          : null;

        const asOf =
          typeof meta.regularMarketTime === "number" &&
          Number.isFinite(meta.regularMarketTime)
            ? new Date(meta.regularMarketTime * 1_000)
            : new Date();

        const currency = (meta.currency ?? instrument.currency)
          .trim()
          .toUpperCase();

        succeeded.push({
          instrumentId: instrument.instrumentId,
          price: formatDecimal8(priceDec),
          currency: /^[A-Z]{3}$/.test(currency) ? currency : instrument.currency,
          previousClose: prevCloseDec ? formatDecimal8(prevCloseDec) : null,
          changePct,
          asOf,
          source: this.name,
        });
      } catch (err) {
        failed.push({
          id: instrument.instrumentId,
          symbol,
          reason: err instanceof Error ? err.message : "Unknown fetch error",
        });
      }
    });

    return { succeeded, failed };
  }
}
