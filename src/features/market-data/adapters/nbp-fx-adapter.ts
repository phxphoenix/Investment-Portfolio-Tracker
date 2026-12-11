import { formatDecimal8, MarketDecimal } from "../staleness";
import { fetchWithRetry } from "./http-client";
import type {
  AdapterBatchResult,
  FxRateProvider,
  HttpClientOptions,
  NormalizedFxRate,
} from "./types";

const NBP_API_BASE = "https://api.nbp.pl/api/exchangerates";
const DEFAULT_MAX_LOOKBACK_DAYS = 7;

interface NbpTableResponse {
  table: string;
  no: string;
  effectiveDate: string;
  rates: Array<{
    currency: string;
    code: string;
    mid: number;
  }>;
}

interface NbpSingleRateResponse {
  table: string;
  currency: string;
  code: string;
  rates: Array<{
    no: string;
    effectiveDate: string;
    mid: number;
  }>;
}

function subtractUtcDays(isoDate: string, days: number): string {
  const [yearStr, monthStr, dayStr] = isoDate.split("-");
  const date = new Date(
    Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr))
  );
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

export interface NbpFxAdapterOptions extends HttpClientOptions {
  maxLookbackDays?: number;
}

export class NbpFxAdapter implements FxRateProvider {
  public readonly name = "nbp_table_a";
  private readonly options: NbpFxAdapterOptions;

  constructor(options: NbpFxAdapterOptions = {}) {
    this.options = options;
  }

  async fetchLatestTable(
    currencies?: string[]
  ): Promise<AdapterBatchResult<NormalizedFxRate>> {
    const url = `${NBP_API_BASE}/tables/A/?format=json`;
    const filterSet =
      currencies && currencies.length > 0
        ? new Set(currencies.map((c) => c.trim().toUpperCase()))
        : null;

    try {
      const response = await fetchWithRetry(url, {
        ...this.options,
        headers: { Accept: "application/json" },
      });

      if (!response.ok) {
        return {
          succeeded: [],
          failed: [
            {
              id: "NBP_TABLE_A",
              symbol: "TABLE_A",
              reason: `NBP HTTP ${response.status}`,
            },
          ],
        };
      }

      const tables = (await response.json()) as NbpTableResponse[];
      const latest = tables[0];
      if (!latest || !Array.isArray(latest.rates)) {
        return {
          succeeded: [],
          failed: [
            {
              id: "NBP_TABLE_A",
              symbol: "TABLE_A",
              reason: "Empty NBP Table A payload",
            },
          ],
        };
      }

      const asOf = new Date(`${latest.effectiveDate}T12:00:00Z`);
      const succeeded: NormalizedFxRate[] = [];

      for (const entry of latest.rates) {
        const code = entry.code.trim().toUpperCase();
        if (filterSet && !filterSet.has(code)) continue;
        if (typeof entry.mid !== "number" || !Number.isFinite(entry.mid) || entry.mid <= 0) {
          continue;
        }
        succeeded.push({
          baseCurrency: code,
          quoteCurrency: "PLN",
          rate: formatDecimal8(entry.mid),
          rateDate: latest.effectiveDate,
          source: this.name,
          asOf,
          isFallbackDate: false,
        });
      }

      return { succeeded, failed: [] };
    } catch (err) {
      return {
        succeeded: [],
        failed: [
          {
            id: "NBP_TABLE_A",
            symbol: "TABLE_A",
            reason: err instanceof Error ? err.message : "NBP fetch error",
          },
        ],
      };
    }
  }

  async fetchRateForDate(
    baseCurrency: string,
    quoteCurrency: string,
    date: string
  ): Promise<NormalizedFxRate | null> {
    const base = baseCurrency.trim().toUpperCase();
    const quote = quoteCurrency.trim().toUpperCase();

    // Short-circuit identical currency pairs (e.g. PLN -> PLN) with zero HTTP calls
    if (base === quote) {
      return {
        baseCurrency: base,
        quoteCurrency: quote,
        rate: "1.00000000",
        rateDate: date,
        source: "identity",
        asOf: new Date(`${date}T12:00:00Z`),
        isFallbackDate: false,
      };
    }

    if (quote === "PLN") {
      return this.fetchSingleToPlnWithLookback(base, date);
    }

    if (base === "PLN") {
      const inverse = await this.fetchSingleToPlnWithLookback(quote, date);
      if (!inverse) return null;
      const invRate = new MarketDecimal(1).div(inverse.rate);
      return {
        baseCurrency: "PLN",
        quoteCurrency: quote,
        rate: formatDecimal8(invRate),
        rateDate: inverse.rateDate,
        source: this.name,
        asOf: inverse.asOf,
        isFallbackDate: inverse.isFallbackDate,
      };
    }

    // Cross-rate via PLN (e.g. EUR -> USD)
    const [baseToPln, quoteToPln] = await Promise.all([
      this.fetchSingleToPlnWithLookback(base, date),
      this.fetchSingleToPlnWithLookback(quote, date),
    ]);
    if (!baseToPln || !quoteToPln) return null;

    const crossRate = new MarketDecimal(baseToPln.rate).div(quoteToPln.rate);
    return {
      baseCurrency: base,
      quoteCurrency: quote,
      rate: formatDecimal8(crossRate),
      rateDate: baseToPln.rateDate,
      source: this.name,
      asOf: baseToPln.asOf,
      isFallbackDate: Boolean(baseToPln.isFallbackDate || quoteToPln.isFallbackDate),
    };
  }

  private async fetchSingleToPlnWithLookback(
    currencyCode: string,
    requestedDate: string
  ): Promise<NormalizedFxRate | null> {
    const maxLookback = this.options.maxLookbackDays ?? DEFAULT_MAX_LOOKBACK_DAYS;

    for (let offset = 0; offset <= maxLookback; offset += 1) {
      const candidateDate = subtractUtcDays(requestedDate, offset);
      const url = `${NBP_API_BASE}/rates/A/${encodeURIComponent(
        currencyCode
      )}/${candidateDate}/?format=json`;

      try {
        const response = await fetchWithRetry(url, {
          ...this.options,
          headers: { Accept: "application/json" },
        });

        if (response.status === 404) {
          // Weekend or Polish public holiday — step back one calendar day
          continue;
        }

        if (!response.ok) {
          return null;
        }

        const payload = (await response.json()) as NbpSingleRateResponse;
        const entry = payload.rates?.[0];
        if (
          !entry ||
          typeof entry.mid !== "number" ||
          !Number.isFinite(entry.mid) ||
          entry.mid <= 0
        ) {
          continue;
        }

        return {
          baseCurrency: currencyCode,
          quoteCurrency: "PLN",
          rate: formatDecimal8(entry.mid),
          rateDate: entry.effectiveDate,
          source: this.name,
          asOf: new Date(`${entry.effectiveDate}T12:00:00Z`),
          isFallbackDate: entry.effectiveDate !== requestedDate,
        };
      } catch {
        return null;
      }
    }

    return null;
  }
}
