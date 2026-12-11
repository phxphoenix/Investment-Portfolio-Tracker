import { describe, expect, it, vi } from "vitest";
import { CryptoMarketAdapter } from "@/features/market-data/adapters/crypto-market-adapter";
import { NbpFxAdapter } from "@/features/market-data/adapters/nbp-fx-adapter";
import type { MarketInstrumentTarget } from "@/features/market-data/adapters/types";
import { YahooFinanceAdapter } from "@/features/market-data/adapters/yahoo-finance-adapter";

const instantSleep = async () => {};

function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("YahooFinanceAdapter", () => {
  const aaplTarget: MarketInstrumentTarget = {
    instrumentId: "11111111-1111-4111-8111-111111111111",
    ticker: "AAPL",
    mic: "XNAS",
    assetClass: "STOCK",
    currency: "USD",
    providerSymbolMap: { yahoo: "AAPL" },
  };

  const cdrTarget: MarketInstrumentTarget = {
    instrumentId: "22222222-2222-4222-8222-222222222222",
    ticker: "CDR",
    mic: "XWAR",
    assetClass: "STOCK",
    currency: "PLN",
    providerSymbolMap: {},
  };

  it("normalizes equity/ETF quotes and infers exchange suffixes for .WA/.DE/.L", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/AAPL?")) {
        return jsonResponse({
          chart: {
            result: [
              {
                meta: {
                  currency: "USD",
                  regularMarketPrice: 225.5,
                  chartPreviousClose: 220.0,
                  regularMarketTime: 1765468800,
                },
              },
            ],
            error: null,
          },
        });
      }
      if (url.includes("/CDR.WA?")) {
        return jsonResponse({
          chart: {
            result: [
              {
                meta: {
                  currency: "PLN",
                  regularMarketPrice: 184.25,
                  chartPreviousClose: 180.0,
                  regularMarketTime: 1765468800,
                },
              },
            ],
            error: null,
          },
        });
      }
      return jsonResponse({ error: "not found" }, 404);
    });

    const adapter = new YahooFinanceAdapter({
      fetchImpl: fetchMock,
      sleep: instantSleep,
    });

    const result = await adapter.fetchQuotes([aaplTarget, cdrTarget]);

    expect(result.failed).toHaveLength(0);
    expect(result.succeeded).toHaveLength(2);

    const aapl = result.succeeded.find((q) => q.instrumentId === aaplTarget.instrumentId);
    expect(aapl).toBeDefined();
    expect(aapl?.price).toBe("225.50000000");
    expect(aapl?.previousClose).toBe("220.00000000");
    expect(aapl?.changePct).toBe("2.5000");
    expect(aapl?.currency).toBe("USD");
    expect(aapl?.source).toBe("yahoo_finance");

    const cdr = result.succeeded.find((q) => q.instrumentId === cdrTarget.instrumentId);
    expect(cdr?.price).toBe("184.25000000");
    expect(cdr?.currency).toBe("PLN");
  });

  it("retries on HTTP 429 and 503 with exponential backoff and succeeds on retry", async () => {
    let attempts = 0;
    const sleepSpy = vi.fn(instantSleep);
    const fetchMock = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response("Too Many Requests", { status: 429 });
      }
      if (attempts === 2) {
        return new Response("Service Unavailable", { status: 503 });
      }
      return jsonResponse({
        chart: {
          result: [
            {
              meta: {
                currency: "USD",
                regularMarketPrice: 199.12345678,
                chartPreviousClose: 199.12345678,
                regularMarketTime: 1765468800,
              },
            },
          ],
        },
      });
    });

    const adapter = new YahooFinanceAdapter({
      fetchImpl: fetchMock,
      maxRetries: 2,
      baseDelayMs: 100,
      sleep: sleepSpy,
    });

    const result = await adapter.fetchQuotes([aaplTarget]);

    expect(attempts).toBe(3);
    expect(sleepSpy).toHaveBeenCalledTimes(2);
    expect(sleepSpy).toHaveBeenNthCalledWith(1, 100);
    expect(sleepSpy).toHaveBeenNthCalledWith(2, 200);
    expect(result.succeeded).toHaveLength(1);
    expect(result.succeeded[0]?.price).toBe("199.12345678");
    expect(result.failed).toHaveLength(0);
  });

  it("records failure cleanly on timeout / persistent 5xx without throwing", async () => {
    const fetchMock = vi.fn(async () => {
      const err = new Error("The operation was aborted due to timeout");
      err.name = "TimeoutError";
      throw err;
    });

    const adapter = new YahooFinanceAdapter({
      fetchImpl: fetchMock,
      maxRetries: 1,
      sleep: instantSleep,
    });

    const result = await adapter.fetchQuotes([aaplTarget]);

    expect(result.succeeded).toHaveLength(0);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]?.id).toBe(aaplTarget.instrumentId);
    expect(result.failed[0]?.reason).toMatch(/timeout|abort/i);
  });
});

describe("CryptoMarketAdapter", () => {
  const btcTarget: MarketInstrumentTarget = {
    instrumentId: "33333333-3333-4333-8333-333333333333",
    ticker: "BTC-USD",
    mic: "CRYPTO",
    assetClass: "CRYPTO",
    currency: "USD",
    providerSymbolMap: { coingecko: "bitcoin", binance: "BTCUSDT" },
  };

  const ethTarget: MarketInstrumentTarget = {
    instrumentId: "44444444-4444-4444-8444-444444444444",
    ticker: "ETH-USD",
    mic: "CRYPTO",
    assetClass: "CRYPTO",
    currency: "USD",
    providerSymbolMap: { coingecko: "ethereum", binance: "ETHUSDT" },
  };

  it("fetches batched CoinGecko prices in a single request", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      expect(url).toContain("api.coingecko.com/api/v3/simple/price");
      return jsonResponse({
        bitcoin: {
          usd: 96543.21,
          usd_24h_change: 3.4567,
          last_updated_at: 1765468800,
        },
        ethereum: {
          usd: 3420.5,
          usd_24h_change: -1.25,
          last_updated_at: 1765468800,
        },
      });
    });

    const adapter = new CryptoMarketAdapter({
      fetchImpl: fetchMock,
      sleep: instantSleep,
    });

    const result = await adapter.fetchQuotes([btcTarget, ethTarget]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.failed).toHaveLength(0);
    expect(result.succeeded).toHaveLength(2);
    expect(result.succeeded[0]?.price).toBe("96543.21000000");
    expect(result.succeeded[0]?.changePct).toBe("3.4567");
    expect(result.succeeded[0]?.source).toBe("coingecko");
  });

  it("falls back to Binance Public API when CoinGecko returns 429", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("coingecko.com")) {
        return new Response("Rate limit exceeded", { status: 429 });
      }
      if (url.includes("api.binance.com") && url.includes("BTCUSDT")) {
        return jsonResponse({
          symbol: "BTCUSDT",
          lastPrice: "97000.12345678",
          prevClosePrice: "95000.00000000",
          priceChangePercent: "2.1054",
          closeTime: 1765468800000,
        });
      }
      return jsonResponse({}, 404);
    });

    const adapter = new CryptoMarketAdapter({
      fetchImpl: fetchMock,
      maxRetries: 0,
      sleep: instantSleep,
    });

    const result = await adapter.fetchQuotes([btcTarget]);

    expect(result.failed).toHaveLength(0);
    expect(result.succeeded).toHaveLength(1);
    expect(result.succeeded[0]?.price).toBe("97000.12345678");
    expect(result.succeeded[0]?.previousClose).toBe("95000.00000000");
    expect(result.succeeded[0]?.source).toBe("binance");
  });
});

describe("NbpFxAdapter", () => {
  it("short-circuits PLN -> PLN to 1.00000000 with zero HTTP calls", async () => {
    const fetchMock = vi.fn();
    const adapter = new NbpFxAdapter({
      fetchImpl: fetchMock,
      sleep: instantSleep,
    });

    const rate = await adapter.fetchRateForDate("PLN", "PLN", "2026-12-13");

    expect(fetchMock).not.toHaveBeenCalled();
    expect(rate).not.toBeNull();
    expect(rate?.rate).toBe("1.00000000");
    expect(rate?.source).toBe("identity");
    expect(rate?.isFallbackDate).toBe(false);
  });

  it("performs weekend/holiday lookback up to 7 prior days when NBP returns 404", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("/2026-12-13/") || url.includes("/2026-12-12/")) {
        return new Response("404 NotFound - Brak danych", { status: 404 });
      }
      if (url.includes("/2026-12-11/")) {
        return jsonResponse({
          table: "A",
          currency: "dolar amerykański",
          code: "USD",
          rates: [{ no: "240/A/NBP/2026", effectiveDate: "2026-12-11", mid: 4.0512 }],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const adapter = new NbpFxAdapter({
      fetchImpl: fetchMock,
      sleep: instantSleep,
    });

    const rate = await adapter.fetchRateForDate("USD", "PLN", "2026-12-13");

    expect(requestedUrls).toHaveLength(3);
    expect(rate).not.toBeNull();
    expect(rate?.rate).toBe("4.05120000");
    expect(rate?.rateDate).toBe("2026-12-11");
    expect(rate?.isFallbackDate).toBe(true);
    expect(rate?.source).toBe("nbp_table_a");
  });

  it("parses NBP Table A latest rates filtered by currency list", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse([
        {
          table: "A",
          no: "240/A/NBP/2026",
          effectiveDate: "2026-12-11",
          rates: [
            { currency: "dolar amerykański", code: "USD", mid: 4.0512 },
            { currency: "euro", code: "EUR", mid: 4.2891 },
            { currency: "funt szterling", code: "GBP", mid: 5.1433 },
          ],
        },
      ])
    );

    const adapter = new NbpFxAdapter({
      fetchImpl: fetchMock,
      sleep: instantSleep,
    });

    const result = await adapter.fetchLatestTable(["USD", "EUR"]);

    expect(result.failed).toHaveLength(0);
    expect(result.succeeded).toHaveLength(2);
    expect(result.succeeded.find((r) => r.baseCurrency === "USD")?.rate).toBe(
      "4.05120000"
    );
    expect(result.succeeded.find((r) => r.baseCurrency === "EUR")?.rate).toBe(
      "4.28910000"
    );
  });
});
