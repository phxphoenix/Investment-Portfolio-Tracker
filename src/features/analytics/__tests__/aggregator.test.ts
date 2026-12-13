import { describe, expect, it } from "vitest";
import { aggregatePortfolioAnalytics } from "@/features/analytics/server/aggregator";
import { toDecimal } from "@/features/ledger/server/decimal-math";
import {
  computeHoldingsSummary,
  type HoldingsComputationInput,
} from "@/features/ledger/server/holdings-service";

const ACC_XTB = "11111111-1111-4111-8111-111111111111";
const ACC_IKE = "22222222-2222-4222-8222-222222222222";
const ACC_CRYPTO = "33333333-3333-4333-8333-333333333333";

const INST_VWCE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INST_MSFT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const INST_BTC = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const INST_CDR = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const TAG_CORE = "99999999-9999-4999-8999-999999999999";

function buildFixtureInput(): HoldingsComputationInput {
  const now = new Date("2026-12-11T16:50:00.000Z");
  return {
    baseCurrency: "PLN",
    now,
    accounts: [
      { id: ACC_XTB, name: "XTB", brokerType: "XTB", currency: "PLN" },
      { id: ACC_IKE, name: "IKE", brokerType: "IKE", currency: "PLN" },
      { id: ACC_CRYPTO, name: "Crypto", brokerType: "CRYPTO", currency: "USD" },
    ],
    instruments: [
      {
        id: INST_VWCE,
        ticker: "VWCE.DE",
        isin: "IE00BK5BQT80",
        mic: "XETR",
        name: "Vanguard FTSE All-World",
        assetClass: "ETF",
        listingCountry: "DE",
        exposureRegion: "Global",
        currency: "EUR",
      },
      {
        id: INST_MSFT,
        ticker: "MSFT",
        isin: "US5949181045",
        mic: "XNAS",
        name: "Microsoft Corp",
        assetClass: "STOCK",
        listingCountry: "US",
        exposureRegion: "US",
        currency: "USD",
      },
      {
        id: INST_BTC,
        ticker: "BTC-USD",
        isin: null,
        mic: "CRYPTO",
        name: "Bitcoin",
        assetClass: "CRYPTO",
        listingCountry: "GLOBAL",
        exposureRegion: "Global",
        currency: "USD",
      },
      {
        id: INST_CDR,
        ticker: "CDR.WA",
        isin: "PLOPTTC00011",
        mic: "XWAR",
        name: "CD Projekt",
        assetClass: "STOCK",
        listingCountry: "PL",
        exposureRegion: "Poland",
        currency: "PLN",
      },
    ],
    transactions: [
      // VWCE held across TWO accounts (IKE: 10, XTB: 5)
      {
        id: "t1",
        accountId: ACC_IKE,
        instrumentId: INST_VWCE,
        type: "BUY",
        executedAt: "2026-01-10T10:00:00.000Z",
        createdAt: "2026-01-10T10:00:00.000Z",
        quantity: "10",
        unitPrice: "100",
        currency: "EUR",
        fxRateToBase: "4.0000",
        fee: "0",
        splitRatio: null,
      },
      {
        id: "t2",
        accountId: ACC_XTB,
        instrumentId: INST_VWCE,
        type: "BUY",
        executedAt: "2026-02-10T10:00:00.000Z",
        createdAt: "2026-02-10T10:00:00.000Z",
        quantity: "5",
        unitPrice: "100",
        currency: "EUR",
        fxRateToBase: "4.0000",
        fee: "0",
        splitRatio: null,
      },
      // MSFT (AC-05 exact scenario: 1 share @ 100 USD, FX 4.00 -> now 110 USD, FX 4.50)
      // Price Return = (110 - 100) * 4.00 = +40.00 PLN
      // FX Impact = 110 * (4.50 - 4.00) = +55.00 PLN
      // Total = +95.00 PLN
      {
        id: "t3",
        accountId: ACC_XTB,
        instrumentId: INST_MSFT,
        type: "BUY",
        executedAt: "2026-03-01T10:00:00.000Z",
        createdAt: "2026-03-01T10:00:00.000Z",
        quantity: "1",
        unitPrice: "100",
        currency: "USD",
        fxRateToBase: "4.0000",
        fee: "0",
        splitRatio: null,
      },
      // BTC-USD with stale quote (> 30m old)
      {
        id: "t4",
        accountId: ACC_CRYPTO,
        instrumentId: INST_BTC,
        type: "BUY",
        executedAt: "2026-04-01T10:00:00.000Z",
        createdAt: "2026-04-01T10:00:00.000Z",
        quantity: "0.01",
        unitPrice: "60000",
        currency: "USD",
        fxRateToBase: "4.0000",
        fee: "0",
        splitRatio: null,
      },
      // CDR.WA bought & completely sold (CLOSED position with +500 PLN realized)
      {
        id: "t5",
        accountId: ACC_XTB,
        instrumentId: INST_CDR,
        type: "BUY",
        executedAt: "2026-01-05T10:00:00.000Z",
        createdAt: "2026-01-05T10:00:00.000Z",
        quantity: "10",
        unitPrice: "150",
        currency: "PLN",
        fxRateToBase: "1.0000",
        fee: "0",
        splitRatio: null,
      },
      {
        id: "t6",
        accountId: ACC_XTB,
        instrumentId: INST_CDR,
        type: "SELL",
        executedAt: "2026-05-05T10:00:00.000Z",
        createdAt: "2026-05-05T10:00:00.000Z",
        quantity: "10",
        unitPrice: "200",
        currency: "PLN",
        fxRateToBase: "1.0000",
        fee: "0",
        splitRatio: null,
      },
    ],
    quotes: [
      {
        instrumentId: INST_VWCE,
        price: "120",
        currency: "EUR",
        previousClose: "119",
        changePct: "0.84",
        asOf: "2026-12-11T16:40:00.000Z",
        source: "yahoo",
      },
      {
        instrumentId: INST_MSFT,
        price: "110",
        currency: "USD",
        previousClose: "108",
        changePct: "1.85",
        asOf: "2026-12-11T16:45:00.000Z",
        source: "yahoo",
      },
      {
        instrumentId: INST_BTC,
        price: "70000",
        currency: "USD",
        previousClose: "69000",
        changePct: "1.45",
        asOf: "2026-12-11T16:08:00.000Z", // 42m old -> stale for crypto (>30m)
        source: "coingecko",
      },
    ],
    fxRates: [
      {
        baseCurrency: "EUR",
        quoteCurrency: "PLN",
        rate: "4.3000",
        rateDate: "2026-12-11",
        asOf: "2026-12-11T12:00:00.000Z",
        source: "nbp",
      },
      {
        baseCurrency: "USD",
        quoteCurrency: "PLN",
        rate: "4.5000",
        rateDate: "2026-12-11",
        asOf: "2026-12-11T12:00:00.000Z",
        source: "nbp",
      },
    ],
    overrides: [],
    tagsByInstrument: {
      [INST_VWCE]: [{ id: TAG_CORE, name: "core", colorToken: "viz-1" }],
      [INST_MSFT]: [{ id: TAG_CORE, name: "core", colorToken: "viz-1" }],
    },
  };
}

describe("aggregatePortfolioAnalytics", () => {
  it("computes exact Price Return + FX Impact === Total Unrealized P&L (AC-05) and separates realized P&L from closed positions (AC-06)", () => {
    const input = buildFixtureInput();
    const holdings = computeHoldingsSummary(input, {
      accountId: "all",
      effectiveStatus: "all",
    });

    const summary = aggregatePortfolioAnalytics(holdings, {
      accountId: "all",
    });

    // Verify exact Price + FX === Total Unrealized using decimal.js
    const price = toDecimal(summary.kpis.totalUnrealizedPriceReturnBase);
    const fx = toDecimal(summary.kpis.totalUnrealizedFxImpactBase);
    const total = toDecimal(summary.kpis.totalUnrealizedPnlBase);
    expect(price.plus(fx).toFixed(4)).toBe(total.toFixed(4));

    // Verify closed CDR.WA position is counted in closedPositionsCount & realized P&L (+500 PLN)
    expect(summary.kpis.openPositionsCount).toBe(3);
    expect(summary.kpis.closedPositionsCount).toBe(1);
    expect(summary.kpis.totalRealizedPnlBase).toBe("500.0000");

    // Verify exact MSFT-only AC-05 numbers when filtered to STOCK
    const stockHoldings = computeHoldingsSummary(input, {
      accountId: "all",
      effectiveStatus: "all",
      assetClass: "STOCK",
    });
    const stockSummary = aggregatePortfolioAnalytics(stockHoldings, {
      accountId: "all",
      assetClass: "STOCK",
    });
    expect(stockSummary.kpis.totalUnrealizedPriceReturnBase).toBe("40.0000");
    expect(stockSummary.kpis.totalUnrealizedFxImpactBase).toBe("55.0000");
    expect(stockSummary.kpis.totalUnrealizedPnlBase).toBe("95.0000");
    expect(stockSummary.kpis.totalUnrealizedPriceReturnPct).toBe("10.00");
    expect(stockSummary.kpis.totalUnrealizedFxImpactPct).toBe("13.75");
    expect(stockSummary.kpis.totalUnrealizedPnlPct).toBe("23.75");
  });

  it("normalizes allocation weights to strictly 100.00% across all 5 dimensions including multi-account holdings (AC-08)", () => {
    const input = buildFixtureInput();
    const holdings = computeHoldingsSummary(input, {
      accountId: "all",
      effectiveStatus: "all",
    });

    const summary = aggregatePortfolioAnalytics(holdings, {
      accountId: "all",
    });

    const dimensions = [
      "assetClass",
      "mic",
      "exposureRegion",
      "currency",
      "account",
    ] as const;

    for (const dim of dimensions) {
      const slices = summary.allocations[dim];
      expect(slices.length).toBeGreaterThan(0);
      const weightSum = slices.reduce(
        (acc, slice) => acc.plus(toDecimal(slice.weightPct)),
        toDecimal(0)
      );
      expect(weightSum.toFixed(2)).toBe("100.00");
    }

    // Account dimension must split VWCE between IKE and XTB (3 accounts total: IKE, XTB, Crypto)
    const accountKeys = summary.allocations.account.map((s) => s.label).sort();
    expect(accountKeys).toEqual(["Crypto", "IKE", "XTB"]);

    // Filtered subset (tag #core -> only VWCE & MSFT) re-normalizes to 100.00%
    const taggedHoldings = computeHoldingsSummary(input, {
      accountId: "all",
      effectiveStatus: "all",
      tagId: TAG_CORE,
    });
    const taggedSummary = aggregatePortfolioAnalytics(taggedHoldings, {
      accountId: "all",
      tagId: TAG_CORE,
    });
    expect(taggedSummary.allocations.assetClass.map((s) => s.key)).toEqual([
      "ETF",
      "STOCK",
    ]);
    const taggedWeightSum = taggedSummary.allocations.assetClass.reduce(
      (acc, s) => acc.plus(toDecimal(s.weightPct)),
      toDecimal(0)
    );
    expect(taggedWeightSum.toFixed(2)).toBe("100.00");
  });

  it("distributes largest-remainder rounding so 3 equal 1/3 positions sum to strictly 100.00%", () => {
    const now = new Date("2026-12-11T16:50:00.000Z");
    const holdings = computeHoldingsSummary(
      {
        baseCurrency: "PLN",
        now,
        accounts: [
          { id: ACC_XTB, name: "XTB", brokerType: "XTB", currency: "PLN" },
        ],
        instruments: [
          {
            id: INST_VWCE,
            ticker: "A",
            isin: null,
            mic: "XWAR",
            name: "Asset A",
            assetClass: "ETF",
            listingCountry: "PL",
            exposureRegion: "Poland",
            currency: "PLN",
          },
          {
            id: INST_MSFT,
            ticker: "B",
            isin: null,
            mic: "XWAR",
            name: "Asset B",
            assetClass: "STOCK",
            listingCountry: "PL",
            exposureRegion: "Poland",
            currency: "PLN",
          },
          {
            id: INST_BTC,
            ticker: "C",
            isin: null,
            mic: "CRYPTO",
            name: "Asset C",
            assetClass: "CRYPTO",
            listingCountry: "GLOBAL",
            exposureRegion: "Global",
            currency: "PLN",
          },
        ],
        transactions: [
          {
            id: "e1",
            accountId: ACC_XTB,
            instrumentId: INST_VWCE,
            type: "BUY",
            executedAt: "2026-01-01T10:00:00.000Z",
            createdAt: "2026-01-01T10:00:00.000Z",
            quantity: "1",
            unitPrice: "100",
            currency: "PLN",
            fxRateToBase: "1",
            fee: "0",
            splitRatio: null,
          },
          {
            id: "e2",
            accountId: ACC_XTB,
            instrumentId: INST_MSFT,
            type: "BUY",
            executedAt: "2026-01-01T10:00:00.000Z",
            createdAt: "2026-01-01T10:00:00.000Z",
            quantity: "1",
            unitPrice: "100",
            currency: "PLN",
            fxRateToBase: "1",
            fee: "0",
            splitRatio: null,
          },
          {
            id: "e3",
            accountId: ACC_XTB,
            instrumentId: INST_BTC,
            type: "BUY",
            executedAt: "2026-01-01T10:00:00.000Z",
            createdAt: "2026-01-01T10:00:00.000Z",
            quantity: "1",
            unitPrice: "100",
            currency: "PLN",
            fxRateToBase: "1",
            fee: "0",
            splitRatio: null,
          },
        ],
        quotes: [
          {
            instrumentId: INST_VWCE,
            price: "100",
            currency: "PLN",
            previousClose: "100",
            changePct: "0",
            asOf: now,
            source: "yahoo",
          },
          {
            instrumentId: INST_MSFT,
            price: "100",
            currency: "PLN",
            previousClose: "100",
            changePct: "0",
            asOf: now,
            source: "yahoo",
          },
          {
            instrumentId: INST_BTC,
            price: "100",
            currency: "PLN",
            previousClose: "100",
            changePct: "0",
            asOf: now,
            source: "coingecko",
          },
        ],
        fxRates: [],
        overrides: [],
        tagsByInstrument: {},
      },
      { accountId: "all", effectiveStatus: "all" }
    );

    const summary = aggregatePortfolioAnalytics(holdings, { accountId: "all" });
    const sum = summary.allocations.assetClass.reduce(
      (acc, s) => acc.plus(toDecimal(s.weightPct)),
      toDecimal(0)
    );
    expect(sum.toFixed(2)).toBe("100.00");
  });

  it("surfaces stale-quote warning metadata with staleCount and oldestQuoteAt (AC-13)", () => {
    const input = buildFixtureInput();
    const holdings = computeHoldingsSummary(input, {
      accountId: "all",
      effectiveStatus: "all",
    });
    const summary = aggregatePortfolioAnalytics(holdings, { accountId: "all" });

    expect(summary.stale.hasStaleData).toBe(true);
    expect(summary.stale.staleCount).toBe(1);
    expect(summary.stale.oldestQuoteAt).toBe("2026-12-11T16:08:00.000Z");
    expect(summary.stale.items).toHaveLength(1);
    expect(summary.stale.items[0]?.ticker).toBe("BTC-USD");
  });

  it("handles an empty portfolio gracefully with zeroed totals and null percentages", () => {
    const holdings = computeHoldingsSummary(
      {
        baseCurrency: "PLN",
        accounts: [],
        instruments: [],
        transactions: [],
        quotes: [],
        fxRates: [],
        overrides: [],
        tagsByInstrument: {},
      },
      { accountId: "all", effectiveStatus: "all" }
    );

    const summary = aggregatePortfolioAnalytics(holdings, { accountId: "all" });
    expect(summary.kpis.openPositionsCount).toBe(0);
    expect(summary.kpis.closedPositionsCount).toBe(0);
    expect(summary.kpis.totalMarketValueBase).toBe("0.0000");
    expect(summary.kpis.totalUnrealizedPnlPct).toBeNull();
    expect(summary.allocations.assetClass).toEqual([]);
    expect(summary.stale.hasStaleData).toBe(false);
    expect(summary.stale.oldestQuoteAt).toBeNull();
  });
});
