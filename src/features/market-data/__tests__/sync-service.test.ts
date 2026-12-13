import { describe, expect, it, vi } from "vitest";
import type {
  FxRateProvider,
  MarketDataProvider,
  MarketInstrumentTarget,
  NormalizedFxRate,
  NormalizedQuote,
} from "@/features/market-data/adapters/types";
import { evaluateQuoteStaleness } from "@/features/market-data/staleness";
import {
  runMarketSync,
  type MarketSyncRepository,
} from "@/features/market-data/sync-service";

const aaplTarget: MarketInstrumentTarget = {
  instrumentId: "11111111-1111-4111-8111-111111111111",
  ticker: "AAPL",
  mic: "XNAS",
  assetClass: "STOCK",
  currency: "USD",
  providerSymbolMap: { yahoo: "AAPL" },
};

const vwceTarget: MarketInstrumentTarget = {
  instrumentId: "22222222-2222-4222-8222-222222222222",
  ticker: "VWCE.DE",
  mic: "XETR",
  assetClass: "ETF",
  currency: "EUR",
  providerSymbolMap: { yahoo: "VWCE.DE" },
};

const btcTarget: MarketInstrumentTarget = {
  instrumentId: "33333333-3333-4333-8333-333333333333",
  ticker: "BTC-USD",
  mic: "CRYPTO",
  assetClass: "CRYPTO",
  currency: "USD",
  providerSymbolMap: { coingecko: "bitcoin", binance: "BTCUSDT" },
};

function createInMemoryRepo(activeInstruments: MarketInstrumentTarget[]) {
  const quoteCache = new Map<string, NormalizedQuote>();
  const fxCache = new Map<string, NormalizedFxRate>();
  const completedJobs: Array<{
    jobId: string;
    status: string;
    fetchedCount: number;
    failedCount: number;
    errorSummary: string | null;
    detailsJson: Record<string, unknown>;
  }> = [];

  const repo: MarketSyncRepository = {
    getActiveInstruments: vi.fn(async () => activeInstruments),
    createSyncJob: vi.fn(async () => "job-uuid-0001"),
    upsertMarketQuotes: vi.fn(async (quotes) => {
      for (const q of quotes) {
        quoteCache.set(q.instrumentId, q);
      }
    }),
    upsertFxRates: vi.fn(async (rates) => {
      for (const r of rates) {
        fxCache.set(`${r.baseCurrency}:${r.quoteCurrency}:${r.rateDate}`, r);
      }
    }),
    completeSyncJob: vi.fn(async (input) => {
      completedJobs.push(input);
    }),
  };

  return { repo, quoteCache, fxCache, completedJobs };
}

describe("Market Sync Orchestrator (AC-12 & AC-13)", () => {
  it("AC-12: deduplicates repeated active instruments and fetches AAPL once", async () => {
    // Simulate 10 tenants holding AAPL — even if duplicate rows were somehow passed,
    // orchestrator deduplicates to a single fetch for AAPL.
    const { repo, quoteCache, completedJobs } = createInMemoryRepo([
      aaplTarget,
      aaplTarget,
      aaplTarget,
    ]);

    const equitiesFetch = vi.fn(async (targets: MarketInstrumentTarget[]) => ({
      succeeded: targets.map((t) => ({
        instrumentId: t.instrumentId,
        price: "230.00000000",
        currency: "USD",
        previousClose: "225.00000000",
        changePct: "2.2222",
        asOf: new Date("2026-12-11T17:00:00Z"),
        source: "yahoo_finance",
      })),
      failed: [],
    }));

    const equitiesProvider: MarketDataProvider = {
      name: "yahoo_finance",
      supports: (i) => i.assetClass !== "CRYPTO",
      fetchQuotes: equitiesFetch,
    };

    const cryptoProvider: MarketDataProvider = {
      name: "crypto_composite",
      supports: (i) => i.assetClass === "CRYPTO",
      fetchQuotes: vi.fn(async () => ({ succeeded: [], failed: [] })),
    };

    const fxProvider: FxRateProvider = {
      name: "nbp_table_a",
      fetchLatestTable: vi.fn(async () => ({
        succeeded: [
          {
            baseCurrency: "USD",
            quoteCurrency: "PLN",
            rate: "4.05000000",
            rateDate: "2026-12-11",
            source: "nbp_table_a",
            asOf: new Date("2026-12-11T12:00:00Z"),
          },
        ],
        failed: [],
      })),
      fetchRateForDate: vi.fn(async () => null),
    };

    const summary = await runMarketSync(
      { jobType: "FULL", triggeredBy: "cron" },
      { repo, equitiesProvider, cryptoProvider, fxProvider }
    );

    expect(equitiesFetch).toHaveBeenCalledTimes(1);
    expect(equitiesFetch.mock.calls[0]?.[0]).toHaveLength(1);
    expect(summary.status).toBe("SUCCESS");
    expect(summary.activeInstrumentCount).toBe(1);
    expect(summary.fetchedQuotesCount).toBe(1);
    expect(summary.failedQuotesCount).toBe(0);
    expect(quoteCache.get(aaplTarget.instrumentId)?.price).toBe("230.00000000");
    expect(completedJobs[0]?.status).toBe("SUCCESS");
  });

  it("AC-13: preserves last known good cached quote on partial provider failure and marks job PARTIAL", async () => {
    const { repo, quoteCache, completedJobs } = createInMemoryRepo([
      aaplTarget,
      vwceTarget,
      btcTarget,
    ]);

    // Pre-populate cached quote for VWCE.DE (must NOT be overwritten on failure)
    const cachedVwce: NormalizedQuote = {
      instrumentId: vwceTarget.instrumentId,
      price: "128.50000000",
      currency: "EUR",
      previousClose: "127.00000000",
      changePct: "1.1811",
      asOf: new Date("2026-12-10T16:00:00Z"),
      source: "yahoo_finance",
    };
    quoteCache.set(vwceTarget.instrumentId, cachedVwce);

    const equitiesProvider: MarketDataProvider = {
      name: "yahoo_finance",
      supports: (i) => i.assetClass !== "CRYPTO",
      fetchQuotes: vi.fn(async () => ({
        succeeded: [
          {
            instrumentId: aaplTarget.instrumentId,
            price: "231.00000000",
            currency: "USD",
            previousClose: "230.00000000",
            changePct: "0.4348",
            asOf: new Date("2026-12-11T17:00:00Z"),
            source: "yahoo_finance",
          },
        ],
        failed: [
          {
            id: vwceTarget.instrumentId,
            symbol: "VWCE.DE",
            reason: "HTTP 429 Too Many Requests",
          },
        ],
      })),
    };

    const cryptoProvider: MarketDataProvider = {
      name: "crypto_composite",
      supports: (i) => i.assetClass === "CRYPTO",
      fetchQuotes: vi.fn(async () => ({
        succeeded: [
          {
            instrumentId: btcTarget.instrumentId,
            price: "96000.00000000",
            currency: "USD",
            previousClose: "95000.00000000",
            changePct: "1.0526",
            asOf: new Date("2026-12-11T17:00:00Z"),
            source: "coingecko",
          },
        ],
        failed: [],
      })),
    };

    const fxProvider: FxRateProvider = {
      name: "nbp_table_a",
      fetchLatestTable: vi.fn(async () => ({ succeeded: [], failed: [] })),
      fetchRateForDate: vi.fn(async () => null),
    };

    const summary = await runMarketSync(
      { jobType: "FULL", triggeredBy: "cron" },
      { repo, equitiesProvider, cryptoProvider, fxProvider }
    );

    expect(summary.status).toBe("PARTIAL");
    expect(summary.fetchedQuotesCount).toBe(2);
    expect(summary.failedQuotesCount).toBe(1);
    expect(summary.failedTickers).toEqual([
      {
        instrumentId: vwceTarget.instrumentId,
        symbol: "VWCE.DE",
        reason: "HTTP 429 Too Many Requests",
      },
    ]);

    // Last known good quote for VWCE.DE is strictly preserved
    expect(quoteCache.get(vwceTarget.instrumentId)?.price).toBe("128.50000000");
    expect(completedJobs[0]?.status).toBe("PARTIAL");
  });

  it("marks sync job FAILED when all providers fail and preserves existing cache", async () => {
    const { repo, quoteCache, completedJobs } = createInMemoryRepo([aaplTarget]);
    quoteCache.set(aaplTarget.instrumentId, {
      instrumentId: aaplTarget.instrumentId,
      price: "220.00000000",
      currency: "USD",
      previousClose: "218.00000000",
      changePct: "0.9174",
      asOf: new Date("2026-12-10T16:00:00Z"),
      source: "yahoo_finance",
    });

    const equitiesProvider: MarketDataProvider = {
      name: "yahoo_finance",
      supports: () => true,
      fetchQuotes: vi.fn(async () => ({
        succeeded: [],
        failed: [
          {
            id: aaplTarget.instrumentId,
            symbol: "AAPL",
            reason: "Upstream timeout",
          },
        ],
      })),
    };

    const cryptoProvider: MarketDataProvider = {
      name: "crypto_composite",
      supports: () => false,
      fetchQuotes: vi.fn(async () => ({ succeeded: [], failed: [] })),
    };

    const fxProvider: FxRateProvider = {
      name: "nbp_table_a",
      fetchLatestTable: vi.fn(async () => ({
        succeeded: [],
        failed: [{ id: "NBP_TABLE_A", symbol: "TABLE_A", reason: "503" }],
      })),
      fetchRateForDate: vi.fn(async () => null),
    };

    const summary = await runMarketSync(
      { jobType: "FULL", triggeredBy: "cron" },
      { repo, equitiesProvider, cryptoProvider, fxProvider }
    );

    expect(summary.status).toBe("FAILED");
    expect(quoteCache.get(aaplTarget.instrumentId)?.price).toBe("220.00000000");
    expect(completedJobs[0]?.status).toBe("FAILED");
  });
});

describe("evaluateQuoteStaleness", () => {
  const now = new Date("2026-12-11T18:00:00Z");

  it("marks missing quote as stale with reason MISSING", () => {
    const res = evaluateQuoteStaleness(null, "STOCK", now);
    expect(res.isStale).toBe(true);
    expect(res.reason).toBe("MISSING");
    expect(res.ageMinutes).toBeNull();
  });

  it("marks recent equity quote (< 60 min) as fresh", () => {
    const res = evaluateQuoteStaleness(
      new Date("2026-12-11T17:30:00Z"),
      "STOCK",
      now
    );
    expect(res.isStale).toBe(false);
    expect(res.reason).toBeNull();
    expect(res.ageMinutes).toBe(30);
  });

  it("marks old crypto quote (> 30 min) as stale with reason EXCEEDED_THRESHOLD", () => {
    const res = evaluateQuoteStaleness(
      new Date("2026-12-11T17:15:00Z"),
      "CRYPTO",
      now
    );
    expect(res.isStale).toBe(true);
    expect(res.reason).toBe("EXCEEDED_THRESHOLD");
    expect(res.ageMinutes).toBe(45);
  });
});
